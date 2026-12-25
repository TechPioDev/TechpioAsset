import type { INestApplication } from '@nestjs/common';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { api, auth, createTestApp, loginAll, type AccountKey, type Session } from './harness.js';

/**
 * v3.30 - a laptop back from repair, still recorded with its holder.
 *
 * Live, 21-25 Dec: a Dell under repair (and graded Damaged) while assigned to
 * an employee could not leave that state. Edit to Available was refused
 * because somebody holds it ("use Return"), and Return and Reassign were both
 * refused because the rules had no UNDER_REPAIR/DAMAGED -> RETURNED step.
 * The edit form then showed the refusal as "This asset changed since the
 * form loaded", so people re-saved it twenty times.
 */

let app: INestApplication;
let s: Record<AccountKey, Session>;

beforeAll(async () => {
  app = await createTestApp();
  s = await loginAll(app);
});

afterAll(async () => {
  await app
    .get(PrismaService)
    .client.$executeRawUnsafe(`DELETE FROM assets WHERE "assetTag" LIKE 'RPRT-%'`);
  await app?.close();
});

const uniq = () => `${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 900 + 100)}`;

/** An assigned laptop sent for repair while still on its holder's record. */
async function heldLaptopInRepair(finalStatus: 'UNDER_REPAIR' | 'DAMAGED') {
  const suffix = uniq();
  const categories = await api(app).get('/api/v1/categories').set(auth(s.itAdmin));
  const itCategory = categories.body.data.find((c: { key: string }) => c.key === 'it-assets');
  const created = await api(app)
    .post('/api/v1/assets')
    .set(auth(s.itAdmin))
    .send({
      assetTag: `RPRT-${suffix}`,
      name: `Repair return laptop ${suffix}`,
      categoryId: itCategory.id,
      serialNumber: `RPRTSN-${suffix}`,
      status: 'AVAILABLE',
    });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.data.id as string;

  const assigned = await api(app)
    .post(`/api/v1/assets/${id}/assign`)
    .set(auth(s.itAdmin))
    .send({ userId: s.employee.user.id, conditionOut: 'GOOD' });
  expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);

  const repair = await api(app)
    .patch(`/api/v1/assets/${id}`)
    .set(auth(s.itAdmin))
    .send({ status: finalStatus, condition: 'DAMAGED' });
  expect(repair.status, JSON.stringify(repair.body)).toBe(200);
  expect(repair.body.data.status).toBe(finalStatus);
  expect(repair.body.data.assignedUser?.id).toBe(s.employee.user.id);
  return id;
}

describe('a held laptop back from repair', () => {
  it('still refuses Available while held - with its real reason, not a lock clash', async () => {
    const id = await heldLaptopInRepair('UNDER_REPAIR');
    const res = await api(app)
      .patch(`/api/v1/assets/${id}`)
      .set(auth(s.itAdmin))
      .send({ status: 'AVAILABLE', condition: 'GOOD' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ILLEGAL_STATE_TRANSITION');
    expect(res.body.code).not.toBe('CONCURRENT_MODIFICATION');
    expect(res.body.detail).toMatch(/Return/);
  });

  it('can be returned from Under repair, landing on the shelf in Good condition', async () => {
    const id = await heldLaptopInRepair('UNDER_REPAIR');
    const res = await api(app)
      .post(`/api/v1/assets/${id}/return`)
      .set(auth(s.itAdmin))
      .send({ conditionIn: 'GOOD', resultingStatus: 'AVAILABLE' });
    expect([200, 201], JSON.stringify(res.body)).toContain(res.status);

    const after = await api(app).get(`/api/v1/assets/${id}`).set(auth(s.itAdmin));
    expect(after.body.data.status).toBe('AVAILABLE');
    expect(after.body.data.condition).toBe('GOOD');
    expect(after.body.data.assignedUser ?? null).toBeNull();
  });

  it('can be returned from Damaged as well', async () => {
    const id = await heldLaptopInRepair('DAMAGED');
    const res = await api(app)
      .post(`/api/v1/assets/${id}/return`)
      .set(auth(s.itAdmin))
      .send({ conditionIn: 'GOOD', resultingStatus: 'AVAILABLE' });
    expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
    const after = await api(app).get(`/api/v1/assets/${id}`).set(auth(s.itAdmin));
    expect(after.body.data.status).toBe('AVAILABLE');
  });

  it('can be handed straight to someone else with Reassign', async () => {
    const id = await heldLaptopInRepair('UNDER_REPAIR');
    const res = await api(app)
      .post(`/api/v1/assets/${id}/reassign`)
      .set(auth(s.itAdmin))
      .send({ userId: s.employee2.user.id, conditionIn: 'GOOD', conditionOut: 'GOOD' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.status).toBe('ASSIGNED');
    expect(res.body.data.assignedUser.id).toBe(s.employee2.user.id);
  });
});
