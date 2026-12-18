import type { INestApplication } from '@nestjs/common';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { api, auth, createTestApp, loginAll, type AccountKey, type Session } from './harness.js';

/**
 * v3.28 - changing or clearing the return date of a loan that is already out.
 * Before this the date could only be set at hand-over, so one typed by mistake
 * ran the overdue reminder for months with no way to take it back.
 */

let app: INestApplication;
let s: Record<AccountKey, Session>;
let prisma: PrismaService;
let categoryId: string;
let foreignCompanyId: string | null = null;
let foreignAssetId: string | null = null;

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  app = await createTestApp();
  s = await loginAll(app);
  prisma = app.get(PrismaService);
  const categories = await api(app).get('/api/v1/categories').set(auth(s.itAdmin));
  categoryId = categories.body.data.find((c: { key: string }) => c.key === 'it-assets').id;

  const foreign = await prisma.client.company.create({
    data: {
      name: `Other Co ${Math.random().toString(36).slice(2, 8)}`,
      legalName: 'Other Co Ltd.',
      baseCurrency: 'INR',
      locale: 'en-IN',
      timezone: 'UTC',
    },
    select: { id: true },
  });
  foreignCompanyId = foreign.id;
  const foreignCategory = await prisma.client.category.create({
    data: { companyId: foreign.id, key: 'hardware', name: 'Hardware' },
    select: { id: true },
  });
  const foreignAsset = await prisma.client.asset.create({
    data: {
      companyId: foreign.id,
      assetTag: 'THEIRS-RD',
      name: 'Somebody else’s phone',
      categoryId: foreignCategory.id,
      qrToken: `qr-rd-${Math.random().toString(36).slice(2, 10)}`,
      status: 'AVAILABLE',
      condition: 'GOOD',
    },
    select: { id: true },
  });
  foreignAssetId = foreignAsset.id;
});

afterAll(async () => {
  await prisma.client.$executeRawUnsafe(`DELETE FROM assets WHERE "assetTag" LIKE 'RDATE-%'`);
  if (foreignCompanyId) await prisma.client.company.delete({ where: { id: foreignCompanyId } });
  await app?.close();
});

async function lentAsset(expectedReturnAt?: string) {
  const suffix = `${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 900 + 100)}`;
  const created = await api(app)
    .post('/api/v1/assets')
    .set(auth(s.itAdmin))
    .send({
      assetTag: `RDATE-${suffix}`,
      name: `Return date phone ${suffix}`,
      categoryId,
      status: 'AVAILABLE',
    });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.data.id as string;
  const assigned = await api(app)
    .post(`/api/v1/assets/${id}/assign`)
    .set(auth(s.itAdmin))
    .send({
      userId: s.employee.user.id,
      conditionOut: 'GOOD',
      ...(expectedReturnAt ? { expectedReturnAt } : {}),
    });
  expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
  return id;
}

const setDate = (who: AccountKey, id: string, expectedReturnAt: string | null) =>
  api(app).patch(`/api/v1/assets/${id}/return-date`).set(auth(s[who])).send({ expectedReturnAt });

const openLoan = (id: string) =>
  prisma.client.assetAssignment.findFirstOrThrow({
    where: { assetId: id, returnedAt: null },
    select: { id: true, expectedReturnAt: true },
  });

describe('changing the return date of a loan that is out (v3.28)', () => {
  it('moves the date, on the loan and the asset, and audits it', async () => {
    const id = await lentAsset(`${day(-200)}T00:00:00.000Z`);
    const res = await setDate('itAdmin', id, day(30));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await openLoan(id)).expectedReturnAt?.toISOString().slice(0, 10)).toBe(day(30));
    const asset = await prisma.client.asset.findUniqueOrThrow({
      where: { id },
      select: { expectedReturnDate: true },
    });
    expect(asset.expectedReturnDate?.toISOString().slice(0, 10)).toBe(day(30));

    const audit = await prisma.client.auditLog.findFirst({
      where: { entityId: id, action: 'ASSET_UPDATED' },
      orderBy: { createdAt: 'desc' },
      select: { actorId: true, previousValues: true, newValues: true },
    });
    expect(audit?.actorId).toBe(s.itAdmin.user.id);
    expect(JSON.stringify(audit?.previousValues)).toContain(day(-200));
    expect(JSON.stringify(audit?.newValues)).toContain(day(30));
  });

  it('clears the date - the asset is kept, not lent', async () => {
    const id = await lentAsset(`${day(-10)}T00:00:00.000Z`);
    const res = await setDate('itAdmin', id, null);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await openLoan(id)).expectedReturnAt).toBeNull();
  });

  it('accepts today, refuses the past', async () => {
    const id = await lentAsset();
    expect((await setDate('itAdmin', id, day(0))).status).toBe(200);
    const past = await setDate('itAdmin', id, day(-1));
    expect(past.status).toBe(422);
    expect(JSON.stringify(past.body)).toMatch(/today or a later date/);
  });

  it('refuses an asset nobody holds', async () => {
    const created = await api(app)
      .post('/api/v1/assets')
      .set(auth(s.itAdmin))
      .send({
        assetTag: `RDATE-LOOSE-${Date.now()}`,
        name: 'Loose phone',
        categoryId,
        status: 'AVAILABLE',
      });
    const res = await setDate('itAdmin', created.body.data.id, day(5));
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toMatch(/Nobody holds this asset/);
  });

  it('is refused to someone who may not lend, and to another company', async () => {
    const id = await lentAsset();
    expect((await setDate('employee', id, day(5))).status).toBe(403);
    expect((await setDate('itAdmin', foreignAssetId!, day(5))).status).toBe(404);
  });

  it('rejects anything but a date or null', async () => {
    const id = await lentAsset();
    const res = await api(app)
      .patch(`/api/v1/assets/${id}/return-date`)
      .set(auth(s.itAdmin))
      .send({ expectedReturnAt: day(5), userId: s.employee2.user.id });
    expect(res.status).toBe(422);
  });
});
