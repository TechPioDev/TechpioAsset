import { Injectable, Logger } from '@nestjs/common';
import { ulid } from 'ulid';
import { AuditAction, Prisma, type Asset } from '@prisma/client';
import type {
  AssetListQuery,
  AssignAssetInput,
  AuthUser,
  CreateAssetInput,
  PageQuery,
  ReassignAssetInput,
  BulkReturnAssetsInput,
  ReturnAssetInput,
  SetReturnDateInput,
  DisposeAssetInput,
  ReceiveTransferInput,
  TransferAssetInput,
  UpdateAssetInput,
} from '@techpioasset/contracts';
import {
  assertTransition,
  IllegalTransitionError,
  describeAssetStatusRefusal,
  assetStatusMachine,
  reconcileConditionAndStatus,
  type AssetCondition,
  ASSET_STATUSES_ASSIGNABLE,
  ASSET_STATUSES_IN_EMPLOYEE_CUSTODY,
  ASSET_STATUSES_WITHOUT_HOLDER,
  detectWarrantyVendor,
  MAX_ASSET_PHOTOS,
  PERMISSIONS,
  requiresSerialNumber,
  type AssetStatus,
  normalizeMacAddress,
  normalizeImei,
  sanitizeAssetSpecs,
  PUSH_CATEGORY,
  fleetBreakdown,
  OUT_OF_FLEET_STATUSES,
  disambiguateNames,
  fleetTrend,
  type FleetTrend,
  warrantyBreakdown,
  type WarrantyBucket,
} from '@techpioasset/domain';
import { AppError } from '../common/errors/app-error.js';
import { ensureOpenAssignment } from './custody-record.js';
import { buildOrderBy, paginate } from '../common/paginate.js';
import { assetScopeFilter, canSeeCost, canSeeVendor, tenantFilter } from '../common/scope.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AiConfigService } from '../ai-config/ai-config.service.js';
import { RoutingAiProvider } from '../providers/ai/routing-ai.provider.js';
import { personMatches } from '../common/person-search.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WebhooksService } from '../integrations/webhooks.service.js';

const SORTABLE = ['createdAt', 'name', 'assetTag', 'status', 'purchaseDate', 'condition'] as const;

/**
 * Ordering for the asset list (v2.27).
 *
 * Every column the table shows is sortable, which means three of them cannot go
 * through the flat buildOrderBy: category and the holder live on relations, and
 * cost is not everyone's to see.
 *
 * Cost is the one worth being careful about. Sorting by a column you are not
 * allowed to read still tells you the answer - order the list by cost and the
 * most expensive kit is at the top whether or not the figures are printed. So a
 * caller without cost visibility does not get that ordering; the request falls
 * back to the default rather than being refused, because the sort came from a
 * heading they should never have been offered.
 */
function assetOrderBy(
  sort: string | undefined,
  order: 'asc' | 'desc',
  showCost: boolean,
): Prisma.AssetOrderByWithRelationInput | Prisma.AssetOrderByWithRelationInput[] {
  if (sort === 'category') return { category: { name: order } };
  // First name then last, matching how the column reads. Null placement is left
  // to the database here: `nulls` is only accepted on this model's own scalars,
  // not on a field reached through two relations, so unheld assets land where
  // Postgres puts them - last ascending, first descending.
  if (sort === 'assignedUser') {
    return [
      { assignedUser: { profile: { firstName: order } } },
      { assignedUser: { profile: { lastName: order } } },
    ];
  }
  if (sort === 'purchaseCost') {
    // Nulls last, not merely default. Postgres sorts NULLs first on DESC, so
    // "most expensive first" opened with every asset that has no cost recorded -
    // the one ordering where the answer is least useful.
    return showCost ? { purchaseCost: { sort: order, nulls: 'last' } } : { createdAt: 'desc' };
  }
  return buildOrderBy(sort, order, SORTABLE, 'createdAt');
}

/** Fields whose changes are worth an audit row. Excludes noise like updatedAt. */
/**
 * What a change to an asset records in the audit trail.
 *
 * v2.40 added brand, model, imei, macAddress and specs. Their absence was found
 * the hard way: fifteen brand corrections were applied to production and left no
 * trace at all, because recordChange compares only the fields named here and
 * returns early when none of them moved.
 *
 * The identifiers are the ones that matter. serialNumber was audited while imei
 * and macAddress were not, so the numbers that identify a phone could be edited
 * silently while the number that identifies a laptop could not - on a register
 * whose whole purpose is saying which device is which, and which is produced as
 * evidence when a device goes missing.
 */
const AUDITED_FIELDS = [
  'name',
  'assetTag',
  'serialNumber',
  'brand',
  'model',
  'imei',
  'macAddress',
  'specs',
  'status',
  'condition',
  'categoryId',
  'assignedUserId',
  'officeId',
  'departmentId',
  'roomId',
  'vendorId',
  'purchaseCost',
  'currentValue',
  'warrantyEndDate',
  // v2.59 - a purchase date edit was written to the asset and to no trail.
  'purchaseDate',
] as const;

@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly webhooks: WebhooksService,
    private readonly notifications: NotificationsService,
    private readonly aiConfig: AiConfigService,
    private readonly ai: RoutingAiProvider,
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Reads
  // ───────────────────────────────────────────────────────────────────────────

  private selection(actor: AuthUser) {
    const showCost = canSeeCost(actor);
    // Who supplied the device is procurement's business, not the holder's.
    // Omitted from the query itself, like cost, so a value the actor may not
    // see never leaves the database.
    const showVendor = canSeeVendor(actor);
    return {
      id: true,
      assetTag: true,
      name: true,
      description: true,
      trackingType: true,
      brand: true,
      model: true,
      serialNumber: true,
      // v2.20 - identity and type-specific specification travel with the asset.
      macAddress: true,
      imei: true,
      specs: true,
      barcode: true,
      qrToken: true,
      status: true,
      condition: true,
      // v2.1 Workstream A — the four status dimensions (null until backfilled/dual-written).
      lifecycleState: true,
      availabilityState: true,
      ownershipType: true,
      assignmentDate: true,
      expectedReturnDate: true,
      warrantyStartDate: true,
      warrantyEndDate: true,
      purchaseDate: true,
      createdAt: true,
      updatedAt: true,
      version: true,
      // Cost columns are omitted from the query itself, not filtered afterwards,
      // so a value the actor may not see never leaves the database.
      purchaseCost: showCost,
      currentValue: showCost,
      currency: showCost,
      category: { select: { id: true, key: true, name: true, icon: true } },
      subcategory: { select: { id: true, key: true, name: true } },
      office: { select: { id: true, name: true } },
      room: { select: { id: true, name: true } },
      department: { select: { id: true, name: true } },
      vendor: showVendor ? ({ select: { id: true, name: true } } as const) : (false as const),
      // v2.47 - the catalogue listing this unit came from, so "what exactly is
      // this and who sold it to us" is answerable from the asset itself.
      // Gated with the vendor for the same reason: it names a supplier.
      vendorProduct: showVendor
        ? ({
            select: { id: true, name: true, brand: true, model: true, warrantyMonths: true },
          } as const)
        : (false as const),
      // v2.76 - uptime and the signed-in user, for the list's two new columns.
      osInfo: {
        select: { lastBootAt: true, lastDiscoveredAt: true, activeUser: true, activeUserAt: true },
      },
      assignedUser: {
        select: {
          id: true,
          email: true,
          // v3.15 - so a holder who has left can be marked wherever named.
          status: true,
          profile: { select: { firstName: true, lastName: true, avatarKey: true } },
        },
      },
      // The open assignment only - one row, so the holder can confirm receipt
      // from a list without opening each device. Bounded by `take`, and closed
      // assignments (the device's whole history) never ride along.
      assignments: {
        where: { returnedAt: null },
        orderBy: { assignedAt: 'desc' },
        take: 1,
        select: {
          id: true,
          // v2.21 - the exact moment, not just the day: two handovers on the
          // same afternoon are otherwise indistinguishable in the kit table.
          assignedAt: true,
          acknowledgedAt: true,
          // v2.80 - so a "confirm receipt" prompt can leave out custody restored
          // from an imported register, which nobody handed over in PioAssets.
          acknowledgementMethod: true,
          expectedReturnAt: true,
          // Who handed the device over - accountability the holder should see.
          assignedBy: {
            select: { id: true, profile: { select: { firstName: true, lastName: true } } },
          },
        },
      },
    } satisfies Prisma.AssetSelect;
  }

  /**
   * Scope and caller-supplied filters, ANDed (never merged).
   *
   * Spreading them into one object let a later key silently replace an earlier
   * one: `?assignedUserId=<someone else>` overwrote the scope's own
   * `assignedUserId`, and an employee could read another employee's assets. An
   * integration test caught it. AND cannot be overridden by construction.
   */
  private listWhere(actor: AuthUser, query: AssetListQuery): Prisma.AssetWhereInput {
    const filters: Prisma.AssetWhereInput = {
      // v2.87 - one status or several: the contract always hands back a
      // list, so "damaged, lost or stolen" is one filter rather than three
      // links, and the dashboard tile can open the set it counted.
      ...(query.status?.length ? { status: { in: query.status as AssetStatus[] } } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.subcategoryId
        ? query.subcategoryId === 'none'
          ? { subcategoryId: null }
          : { subcategoryId: query.subcategoryId }
        : {}),
      ...(query.officeId ? { officeId: query.officeId } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      // Warranty ending inside the window and still in service - the set the
      // dashboard's "Warranty expiring" tile counts. Retired kit is excluded
      // for the same reason the tile excludes it: nobody renews a disposed
      // laptop's warranty.
      ...(query.warrantyWithinDays
        ? {
            warrantyEndDate: {
              gte: new Date(),
              lte: new Date(Date.now() + query.warrantyWithinDays * 86_400_000),
            },
            // Only when the caller has not chosen a status themselves: a second
            // `status` key here would silently overwrite theirs, and a filter
            // accepted and dropped is worse than one refused.
            ...(query.status?.length
              ? {}
              : { status: { notIn: ['DISPOSED', 'DONATED', 'RETIRED'] as const } }),
          }
        : {}),
      ...(query.assignedUserId ? { assignedUserId: query.assignedUserId } : {}),
      // v3.15 - still with somebody who has left. Soft-deleted accounts are
      // DEACTIVATED too, so status alone covers both ways of leaving.
      ...(query.holder === 'left' ? { assignedUser: { status: 'DEACTIVATED' as const } } : {}),
      ...(query.condition ? { condition: query.condition } : {}),
      ...(query.vendorId ? { vendorId: query.vendorId } : {}),
      ...(query.vendorProductId ? { vendorProductId: query.vendorProductId } : {}),
      // v2.1 Workstream A — dimension filters, ANDed like the rest (AST-051).
      ...(query.lifecycleState ? { lifecycleState: query.lifecycleState } : {}),
      ...(query.availabilityState ? { availabilityState: query.availabilityState } : {}),
      ...(query.ownershipType ? { ownershipType: query.ownershipType } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { assetTag: { contains: query.q, mode: 'insensitive' } },
              { serialNumber: { contains: query.q, mode: 'insensitive' } },
              { brand: { contains: query.q, mode: 'insensitive' } },
              { model: { contains: query.q, mode: 'insensitive' } },
              // v2.79 - the holder: "Ravi" finds what Ravi has.
              ...(personMatches(query.q) ? [{ assignedUser: personMatches(query.q)! }] : []),
            ],
          }
        : {}),
    };
    // v3.13 - disposed and donated assets have left the company. They stay
    // out of the list, the export and every total UNLESS the caller asks for a
    // status or lifecycle explicitly - which is how the "Disposed assets" list
    // and a link to one still reach them. Filtering by status is a question
    // about those statuses; no filter at all is a question about the fleet.
    const outOfFleet: Prisma.AssetWhereInput =
      query.status?.length || query.lifecycleState
        ? {}
        : { status: { notIn: [...OUT_OF_FLEET_STATUSES] } };
    return { AND: [assetScopeFilter(actor), filters, outOfFleet] };
  }

  async list(actor: AuthUser, query: AssetListQuery) {
    const where = this.listWhere(actor, query);

    return paginate(query, {
      count: () => this.prisma.client.asset.count({ where }),
      findMany: ({ skip, take }) =>
        this.prisma.client.asset.findMany({
          where,
          skip,
          take,
          orderBy: assetOrderBy(query.sort, query.order, canSeeCost(actor)),
          select: this.selection(actor),
        }),
    });
  }

  /**
   * How many assets there are, by status, across the WHOLE scoped fleet.
   *
   * The dashboard used to work this out by filtering the first page of rows it
   * had already fetched. With pageSize=100 and 169 assets that produced a
   * breakdown summing to 100 - the page size, not the fleet - shown beside a
   * total of 169 taken from the server. Two numbers from two different
   * populations, side by side, one of them silently wrong.
   *
   * Counting belongs in the database because it is the only place that can see
   * every row. Returning the full map rather than a handful of named buckets
   * lets the caller account for every asset: a status nobody thought to show
   * still arrives, and can be totalled instead of vanishing.
   */
  async statusCounts(actor: AuthUser): Promise<{
    total: number;
    byStatus: Record<string, number>;
    byCategory: { name: string; count: number }[];
    /** By TYPE. The donut that said "category" showed one slice: every asset
     *  this company owns is an IT Asset. Type is where the shape actually is. */
    byType: { name: string; count: number }[];
    byOffice: { name: string; count: number }[];
    /** How many of them carry a purchase date, and when. */
    purchase: { dated: number; byMonth: { month: string; count: number }[] };
    /** Warranty expiry, bucketed so the six sum to `total`. */
    warranty: Record<WarrantyBucket, number> & { total: number };
    /**
     * Against a snapshot 20-45 days old. Null until one exists, and null for
     * any caller whose scope is narrower than the whole company - the baseline
     * is company-wide, so there is nothing honest to compare a personal total
     * against.
     */
    trend: FleetTrend | null;
    /** Disposed or donated: gone from the company, so not part of `total`. */
    disposed: number;
  }> {
    const where = this.listWhere(actor, {} as AssetListQuery);
    const db = this.prisma.client;

    const [statusRows, categoryRows, officeRows, typeRows] = await Promise.all([
      db.asset.groupBy({ by: ['status'], where, _count: { _all: true } }),
      db.asset.groupBy({ by: ['categoryId'], where, _count: { _all: true } }),
      db.asset.groupBy({ by: ['officeId'], where, _count: { _all: true } }),
      db.asset.groupBy({ by: ['subcategoryId'], where, _count: { _all: true } }),
    ]);

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const r of statusRows) {
      byStatus[r.status] = r._count._all;
      total += r._count._all;
    }

    // groupBy returns ids; the reader needs names. Fetched for exactly the ids
    // that came back, so an empty fleet costs no second query.
    const named = async (
      pairs: { id: string | null; count: number }[],
      lookup: (
        ids: string[],
      ) => Promise<{ id: string; name: string; category?: { name: string } | null }[]>,
      // What a null id means here. An office with none is "Unassigned"; a type
      // with none is "No type set". Same shape, different sentence.
      whenNull = 'Unassigned',
    ) => {
      const real = pairs.map((p) => p.id).filter((id): id is string => id !== null);
      const rows = await lookup(real);
      const names = new Map(rows.map((r) => [r.id, r.name]));
      // Only types have one; categories and offices are already unique.
      const owners = new Map(rows.map((r) => [r.id, r.category?.name ?? null]));
      const counted = pairs
        .map((p) => ({
          // A null is a real answer and worth seeing, so it is counted rather
          // than dropped.
          name: p.id === null ? whenNull : (names.get(p.id) ?? 'Unknown'),
          count: p.count,
          qualifier: p.id === null ? null : (owners.get(p.id) ?? null),
        }))
        .sort((a, b) => b.count - a.count);

      // Two rows with the same label and different numbers is the fault this
      // dashboard keeps being fixed for. A name that repeats gets its category;
      // a name that does not is left alone.
      return disambiguateNames(counted).map(({ name, count }) => ({ name, count }));
    };

    const [byCategory, byOffice, byType] = await Promise.all([
      named(
        categoryRows.map((r) => ({ id: r.categoryId, count: r._count._all })),
        (ids) =>
          db.category.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      ),
      named(
        officeRows.map((r) => ({ id: r.officeId, count: r._count._all })),
        (ids) =>
          db.office.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      ),
      /*
        Types carry their CATEGORY (v3.9).

        Type names are unique within a category, not across them, so "Laptop"
        under Hardware and "Laptop" under IT assets are two real types that can
        both hold equipment. The donut grouped by type and drew what came back:

            Laptop  53
            Laptop   8

        Two rows a reader cannot tell apart, and - because the slices were
        keyed by name - a chart React would drop a slice from. The category
        comes back with the name so a repeated name can be qualified; a name
        that is unique is still shown on its own.
      */
      named(
        typeRows.map((r) => ({ id: r.subcategoryId, count: r._count._all })),
        (ids) =>
          db.subcategory.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true, category: { select: { name: true } } },
          }),
        'No type set',
      ),
    ]);

    // Purchase dates, for the growth chart.
    //
    // Only the dates, and only for rows that have one - so this stays small
    // whatever the fleet size, and shrinks to nothing on a fleet that has
    // never recorded a purchase. It goes through the same `where` as
    // everything else rather than raw SQL, because raw SQL would step around
    // the caller's scope.
    const dates = await db.asset.findMany({
      where: { AND: [where, { purchaseDate: { not: null } }] },
      select: { purchaseDate: true },
    });

    const months = new Map<string, number>();
    for (const row of dates) {
      const d = row.purchaseDate;
      if (!d) continue;
      const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      months.set(month, (months.get(month) ?? 0) + 1);
    }

    // Warranty ends, for the expiry timeline. Same shape as the purchase dates
    // above: only the column, only rows that have one, through the same
    // `where`. The bucketing itself lives in the domain so the API and both
    // apps cannot disagree about where a boundary falls.
    const warrantyEnds = await db.asset.findMany({
      where: { AND: [where, { warrantyEndDate: { not: null } }] },
      select: { warrantyEndDate: true },
    });

    // The freshest snapshot that is still old enough to be worth comparing
    // against: newest-first inside a 20-to-45-day window. Ordering the other
    // way would compare today with six weeks ago while the nightly job has
    // five fresher rows. fleetTrend refuses a baseline outside the window
    // rather than comparing against whatever happens to be nearest, and
    // reports how old the one it accepted really is.
    //
    // ONLY for a caller who sees the whole company. The snapshot is a
    // company-wide count, while `total` above is scoped: for an employee with
    // OWN scope it is the three assets they hold. Comparing those two numbers
    // would report "-166 in 30 days" to someone whose fleet never changed -
    // the same mistake as the breakdown that summed to the page size, with a
    // month's distance hiding it.
    const now = new Date();
    const windowStart = new Date(now.getTime() - 45 * 86_400_000);
    const windowEnd = new Date(now.getTime() - 20 * 86_400_000);
    const baseline =
      actor.scope === 'ALL'
        ? await db.fleetSnapshot.findFirst({
            where: {
              companyId: actor.companyId,
              takenOn: { gte: windowStart, lte: windowEnd },
              // Snapshots taken before v3.13 counted disposed assets in the
              // total. Comparing one of those with today's total would report
              // every past disposal as the fleet shrinking.
              excludesDisposed: true,
            },
            orderBy: { takenOn: 'desc' },
            select: { takenOn: true, total: true },
          })
        : null;

    return {
      total,
      trend: fleetTrend(total, baseline, now),
      // Through the same scope as everything else, with only the status
      // filter swapped - so a manager sees their own department's disposals.
      disposed: await db.asset.count({
        where: this.listWhere(actor, { status: [...OUT_OF_FLEET_STATUSES] } as AssetListQuery),
      }),
      byStatus,
      byCategory,
      byType,
      byOffice,
      warranty: warrantyBreakdown(
        warrantyEnds.map((r) => r.warrantyEndDate),
        total,
      ),
      purchase: {
        dated: dates.length,
        byMonth: [...months.entries()]
          .map(([month, count]) => ({ month, count }))
          .sort((a, b) => a.month.localeCompare(b.month)),
      },
    };
  }

  /**
   * Record what every company's fleet looks like today (v3.6).
   *
   * Run once a night by the sweep. One row per company per day, upserted, so a
   * restart or a manual re-run cannot produce two rows for the same morning and
   * cannot make a day's history disappear either.
   *
   * It counts across the WHOLE company rather than through `listWhere`: this is
   * a fact about the fleet, not about whoever happens to be asking, and a
   * background job has no actor whose scope could narrow it.
   */
  async recordFleetSnapshots(): Promise<{ companies: number }> {
    const db = this.prisma.client;
    const companies = await db.company.findMany({
      where: { deletedAt: null },
      select: { id: true },
    });

    // Midnight UTC: the row describes a DAY, so the time of night the sweep
    // happens to run must not change which day it lands on.
    const takenOn = new Date();
    takenOn.setUTCHours(0, 0, 0, 0);

    for (const company of companies) {
      const rows = await db.asset.groupBy({
        by: ['status'],
        // The same fleet the dashboard counts: disposed and donated excluded.
        where: {
          companyId: company.id,
          deletedAt: null,
          status: { notIn: [...OUT_OF_FLEET_STATUSES] },
        },
        _count: { _all: true },
      });

      const byStatus: Record<string, number> = {};
      let total = 0;
      for (const r of rows) {
        byStatus[r.status] = r._count._all;
        total += r._count._all;
      }

      // The same grouping the dashboard shows, so a card and its trend are
      // never counting different things.
      const f = fleetBreakdown(byStatus, total);
      const counts = {
        total: f.total,
        assigned: f.assigned,
        available: f.available,
        inStock: f.inStock,
        onOrder: f.onOrder,
        underRepair: f.underRepair,
        critical: f.critical,
        retired: f.retired,
        other: f.other,
      };

      await db.fleetSnapshot.upsert({
        where: { companyId_takenOn: { companyId: company.id, takenOn } },
        // Set on update too: a row for today written before v3.13 is being
        // recounted on the new definition, so it must say so.
        create: { companyId: company.id, takenOn, ...counts, excludesDisposed: true },
        update: { ...counts, excludesDisposed: true },
      });
    }

    return { companies: companies.length };
  }

  /**
   * All assets matching the list filters, flattened for CSV export. Honours the
   * caller's scope and cost visibility; capped so an export can't become an
   * unbounded scan. Cost is a column only when the caller may see it.
   */
  async exportRows(
    actor: AuthUser,
    query: AssetListQuery,
  ): Promise<{ columns: { key: string; label: string }[]; rows: Record<string, string>[] }> {
    const where = this.listWhere(actor, query);
    const showCost = canSeeCost(actor);
    const assets = await this.prisma.client.asset.findMany({
      where,
      take: 10_000,
      orderBy: { assetTag: 'asc' },
      select: this.selection(actor),
    });

    const columns = [
      { key: 'assetTag', label: 'Asset tag' },
      { key: 'name', label: 'Name' },
      { key: 'category', label: 'Category' },
      { key: 'status', label: 'Status' },
      { key: 'condition', label: 'Condition' },
      { key: 'serialNumber', label: 'Serial number' },
      { key: 'office', label: 'Office' },
      { key: 'assignedTo', label: 'Assigned to' },
      ...(showCost ? [{ key: 'purchaseCost', label: 'Purchase cost' }] : []),
    ];

    const rows = assets.map((a) => {
      const holder = (a as { assignedUser?: { email?: string } | null }).assignedUser;
      const cost = (a as { purchaseCost?: unknown }).purchaseCost;
      return {
        assetTag: a.assetTag,
        name: a.name,
        category: (a as { category?: { name?: string } | null }).category?.name ?? '',
        status: a.status,
        condition: a.condition,
        serialNumber: a.serialNumber ?? '',
        office: (a as { office?: { name?: string } | null }).office?.name ?? '',
        assignedTo: holder?.email ?? '',
        ...(showCost ? { purchaseCost: cost != null ? String(cost) : '' } : {}),
      };
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.DATA_EXPORTED,
      entityType: 'Asset',
      entityId: 'export',
      newValues: {
        rows: rows.length,
        filters: { q: query.q ?? null, status: query.status?.join(',') ?? null },
      },
    });

    return { columns, rows };
  }

  /** 404 rather than 403 outside scope - see UsersService.findOne for why. */
  async findOne(actor: AuthUser, id: string) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, ...assetScopeFilter(actor) },
      select: {
        ...this.selection(actor),
        notes: true,
        manufacturerPartNumber: true,
        expectedReplacementDate: true,
        // v2.61 - the unit's own picture, if somebody photographed it. The
        // bytes come through the condition-photo route, which serves any
        // attachment hung off the asset.
        // v2.66 - `entityType` says which kind the primary picture is: one of
        // the unit ('AssetPhoto') or a condition photo somebody chose to lead.
        photo: { select: { id: true, mimeType: true, createdAt: true, entityType: true } },
        // v2.61 - the listing's primary image id, so the detail page can lead
        // with the catalogue picture. Only here, not in the list selection:
        // one join per row is not worth paying on every asset list. Gated
        // with the vendor, like the rest of the listing.
        ...(canSeeVendor(actor)
          ? {
              vendorProduct: {
                select: {
                  id: true,
                  name: true,
                  brand: true,
                  model: true,
                  warrantyMonths: true,
                  images: { where: { isPrimary: true }, select: { id: true }, take: 1 },
                },
              },
            }
          : {}),
        assignments: {
          orderBy: { assignedAt: 'desc' },
          take: 20,
          select: {
            id: true,
            assignedAt: true,
            returnedAt: true,
            conditionOut: true,
            acknowledgedAt: true,
            expectedReturnAt: true,
            accessoriesIssued: true,
            assignedBy: {
              select: { id: true, profile: { select: { firstName: true, lastName: true } } },
            },
            user: {
              select: {
                id: true,
                email: true,
                profile: { select: { firstName: true, lastName: true } },
              },
            },
            assetReturn: {
              select: { returnedAt: true, conditionIn: true, damageNotes: true },
            },
          },
        },
        conditionLogs: {
          orderBy: { recordedAt: 'desc' },
          take: 20,
          select: {
            id: true,
            recordedAt: true,
            previousStatus: true,
            newStatus: true,
            previousCondition: true,
            newCondition: true,
            reason: true,
          },
        },
        // v2.5 H4 — what discovery knows about this machine, and the derived
        // health. All null/empty until an agent or connector has reported.
        hardwareProfile: true,
        osInfo: true,
        health: {
          select: {
            overall: true,
            grade: true,
            subScores: true,
            recommendations: true,
            capped: true,
            computedAt: true,
          },
        },
        _count: { select: { installedSoftware: true } },
        // The open transfer, if the asset is on the road - one row, so the
        // detail page can say where it is heading and offer "confirm arrival".
        transfers: {
          where: { receivedAt: null },
          orderBy: { transferredAt: 'desc' },
          take: 1,
          select: {
            id: true,
            transferredAt: true,
            reason: true,
            fromOffice: { select: { id: true, name: true } },
            toOffice: { select: { id: true, name: true } },
          },
        },
        // End of life, if it has one. Proceeds are money and follow the same
        // rule as every other price: Finance and Super Admin only.
        disposal: {
          select: {
            method: true,
            disposedAt: true,
            proceeds: canSeeCost(actor),
            currency: canSeeCost(actor),
            recipient: true,
            reason: true,
            approvedBy: {
              select: { id: true, profile: { select: { firstName: true, lastName: true } } },
            },
          },
        },
      },
    });

    if (!asset) throw AppError.notFound('Asset', id);

    // The image list collapses to one id: `primaryImageId` is what the
    // catalogue endpoints already call it, so the web reads one shape.
    const listing = (asset as { vendorProduct?: { images?: { id: string }[] } | null })
      .vendorProduct;
    const vendorProduct =
      listing === undefined
        ? {}
        : {
            vendorProduct: listing
              ? (({ images, ...rest }) => ({ ...rest, primaryImageId: images?.[0]?.id ?? null }))(
                  listing,
                )
              : null,
          };

    // v2.65 - every photograph of the unit (up to five), the cover first, then
    // oldest first. `photo` above stays the cover, which is all an older phone
    // reads. The bytes come through the same route as the cover's.
    const coverId = (asset as { photo?: { id: string } | null }).photo?.id ?? null;
    const unitPhotos = await this.prisma.client.attachment.findMany({
      where: { assetId: id, entityType: 'AssetPhoto', deletedAt: null },
      orderBy: { createdAt: 'asc' },
      take: MAX_ASSET_PHOTOS,
      select: { id: true, mimeType: true, sizeBytes: true, createdAt: true },
    });
    const photos = [
      ...unitPhotos.filter((p) => p.id === coverId),
      ...unitPhotos.filter((p) => p.id !== coverId),
    ];

    // Counted, not measured: `assignments` is capped at 20 above, so deriving
    // the total from its length reported a device assigned 30 times as 20.
    // "This device has been assigned N times" is the one number an employee
    // is shown about its past, so it has to be the real one.
    const assignmentCount = await this.prisma.client.assetAssignment.count({
      where: { assetId: id },
    });

    /**
     * v2.89 - what people have said about this asset and nobody has closed.
     *
     * Feeds the health score (`assetHealth` in @techpioasset/domain), which
     * is derived rather than stored: close the request and the score rises
     * again on its own. Grouped rather than counted four times - one query,
     * and a kind with nothing open simply does not appear.
     */
    const complaints = await this.prisma.client.assetRequest.groupBy({
      by: ['type'],
      where: {
        replacesAssetId: id,
        type: { in: ['DAMAGE', 'REPAIR', 'UPGRADE', 'REPLACEMENT'] },
        status: { notIn: ['COMPLETED', 'CANCELLED', 'REJECTED', 'DRAFT'] },
      },
      _count: { _all: true },
    });
    const openComplaints = Object.fromEntries(
      complaints.map((row) => [row.type, row._count._all]),
    ) as Record<string, number>;

    // OWN-scope viewers (employees looking at their own device) get the
    // device's history without their colleagues' identities: their own
    // assignment rows stay named, everyone else's collapse to "assigned
    // before" - plus a count, so "this device has been assigned 3 times"
    // stays answerable (v2.12 least-privilege audit, G3). Damage notes on
    // other people's returns are internal detail and go with the name.
    if (actor.scope === 'OWN') {
      return {
        ...asset,
        ...vendorProduct,
        photos,
        openComplaints,
        // Notes stay visible to the device's holder (owner decision,
        // 2026-08-12): they carry the device's specs and known problems, and
        // an OWN-scope viewer can only ever fetch their own asset. The flip
        // side is deliberate too - remarks IT wants kept from the holder
        // belong in maintenance records, not the asset's notes box.
        assignmentCount,
        assignments: asset.assignments.map((assignment) =>
          assignment.user?.id === actor.id
            ? assignment
            : {
                ...assignment,
                user: null,
                assignedBy: null,
                assetReturn: assignment.assetReturn
                  ? { ...assignment.assetReturn, damageNotes: null }
                  : null,
              },
        ),
      };
    }
    return { ...asset, ...vendorProduct, photos, assignmentCount, openComplaints };
  }

  /** v2.5 H4 — the discovered software inventory, paginated (Software tab). */
  async listSoftware(actor: AuthUser, id: string, query: PageQuery) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, ...assetScopeFilter(actor) },
      select: { id: true },
    });
    if (!asset) throw AppError.notFound('Asset', id);
    return paginate(query, {
      count: () => this.prisma.client.installedSoftware.count({ where: { assetId: id } }),
      findMany: ({ skip, take }) =>
        this.prisma.client.installedSoftware.findMany({
          where: { assetId: id },
          orderBy: { name: 'asc' },
          skip,
          take,
          select: {
            id: true,
            name: true,
            version: true,
            publisher: true,
            installedAt: true,
            lastDiscoveredAt: true,
          },
        }),
    });
  }

  /** Resolves a QR token to an asset, subject to the same scope rules. */
  async findByQrToken(actor: AuthUser, qrToken: string) {
    const asset = await this.prisma.client.asset.findFirst({
      where: { qrToken, ...assetScopeFilter(actor) },
      select: this.selection(actor),
    });
    if (!asset) throw AppError.notFound('Asset');
    return asset;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Writes
  // ───────────────────────────────────────────────────────────────────────────

  async create(actor: AuthUser, input: CreateAssetInput) {
    // v3.16 - the tag is checked here, by name, before the database has to
    // refuse it with a message that named nothing.
    await this.assertAssetTagFree(actor, input.assetTag, null);
    if (requiresSerialNumber(input.trackingType) && input.serialNumber) {
      await this.assertSerialAvailable(actor, input.serialNumber, input.duplicateExceptionReason);
    }

    // v2.20 - identity fields are normalised before the uniqueness check, so
    // "aa-bb-cc-dd-ee-ff" and "AA:BB:CC:DD:EE:FF" cannot both be registered.
    const identity = await this.resolveIdentity(actor, input, null);
    const specs = await this.resolveSpecs(actor, input.subcategoryId ?? null, input.specs);

    // Only cost-visible roles (Finance / Super Admin) may record a price; anyone
    // else registering an asset simply leaves it for Finance to price later.
    if (input.purchaseCost !== undefined && input.purchaseCost !== null && !canSeeCost(actor)) {
      throw new AppError('FORBIDDEN', 'Only Finance can set an asset price');
    }

    const asset = await this.prisma.client.asset.create({
      data: {
        companyId: actor.companyId,
        assetTag: input.assetTag,
        name: input.name,
        description: input.description,
        categoryId: input.categoryId,
        subcategoryId: input.subcategoryId ?? null,
        trackingType: input.trackingType,
        brand: input.brand ?? null,
        model: input.model ?? null,
        serialNumber: input.serialNumber ?? null,
        manufacturerPartNumber: input.manufacturerPartNumber ?? null,
        barcode: input.barcode ?? null,
        macAddress: identity.macAddress,
        imei: identity.imei,
        specs: specs ?? Prisma.DbNull,
        // Opaque and unguessable: the QR code carries this, never asset data.
        qrToken: ulid(),
        purchaseDate: input.purchaseDate ?? null,
        purchaseCost: input.purchaseCost ? new Prisma.Decimal(input.purchaseCost) : null,
        currency: input.currency ?? null,
        vendorId: input.vendorId ?? null,
        purchaseOrderNumber: input.purchaseOrderNumber ?? null,
        warrantyStartDate: input.warrantyStartDate ?? null,
        warrantyEndDate: input.warrantyEndDate ?? null,
        expectedReplacementDate: input.expectedReplacementDate ?? null,
        officeId: input.officeId ?? null,
        buildingId: input.buildingId ?? null,
        floorId: input.floorId ?? null,
        roomId: input.roomId ?? null,
        departmentId: input.departmentId ?? null,
        condition: input.condition,
        status: input.status,
        notes: input.notes ?? null,
        duplicateExceptionReason: input.duplicateExceptionReason ?? null,
        duplicateExceptionById: input.duplicateExceptionReason ? actor.id : null,
        createdById: actor.id,
        updatedById: actor.id,
      },
      select: this.selection(actor),
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_CREATED,
      entityType: 'Asset',
      entityId: asset.id,
      newValues: { assetTag: input.assetTag, name: input.name, status: input.status },
    });

    // v2.6 A3: integrations may care about new assets.
    void this.webhooks.publish(actor.companyId, 'asset.created', {
      assetId: asset.id,
      assetTag: input.assetTag,
      name: input.name,
    });

    return asset;
  }

  /**
   * Price rules (product decision):
   * - Only cost-visible roles (Finance / Super Admin) may touch a price.
   * - Once recorded it is write-once: Finance cannot change it. Only a Super
   *   Admin (permissions:manage) may correct a genuine mistake, audit-logged.
   */
  private assertPriceChangeAllowed(actor: AuthUser, before: { purchaseCost?: unknown }): void {
    if (!canSeeCost(actor)) {
      throw new AppError('FORBIDDEN', 'Only Finance can set an asset price');
    }
    const hadCost = before.purchaseCost !== null && before.purchaseCost !== undefined;
    const isSuperAdmin = actor.permissions.includes(PERMISSIONS.PERMISSIONS_MANAGE);
    if (hadCost && !isSuperAdmin) {
      throw new AppError('FORBIDDEN', 'The price is already recorded and cannot be changed', {
        detail: 'Prices are entered once. Ask a Super Admin if a correction is needed.',
      });
    }
  }

  /**
   * Records an asset's price. A deliberately narrow write so Finance can price
   * an asset without holding the general assets:update permission — pricing is
   * their whole write surface, and it is write-once (see above).
   */
  async setPrice(actor: AuthUser, id: string, input: { purchaseCost: string; currency?: string }) {
    const before = await this.loadForWrite(actor, id);
    this.assertPriceChangeAllowed(actor, before as { purchaseCost?: unknown });

    const after = await this.prisma.client.asset.update({
      where: { id },
      data: {
        purchaseCost: new Prisma.Decimal(input.purchaseCost),
        ...(input.currency ? { currency: input.currency } : {}),
        updatedById: actor.id,
        version: { increment: 1 },
      },
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_COST_CHANGED,
      entityType: 'Asset',
      entityId: id,
      previousValues: {
        purchaseCost: String((before as { purchaseCost?: unknown }).purchaseCost ?? ''),
      },
      newValues: { purchaseCost: input.purchaseCost },
    });

    void after;
    return this.findOne(actor, id);
  }

  /**
   * Warranty paste-and-extract (v2.16): proposes a warranty end date from text
   * the technician pasted off the manufacturer's warranty page. Proposal only —
   * nothing is saved here; the technician confirms and the ordinary update path
   * (with its audit entry) records the date. Every call passes the AI gate
   * first and lands in the usage ledger either way.
   */
  async extractWarranty(actor: AuthUser, id: string, text: string) {
    const asset = await this.loadForWrite(actor, id);

    const gate = await this.aiConfig.gate(actor.companyId, 'WARRANTY_EXTRACTION', {
      officeId: actor.officeId,
      roleKeys: actor.roles,
    });
    if (!gate.enabled) {
      throw new AppError('AI_DISABLED', 'AI warranty extraction is switched off', {
        detail:
          gate.reason === 'GLOBALLY_DISABLED' || gate.reason === 'PAUSED'
            ? 'AI is disabled for this company. A Super Admin can enable it under Settings → AI.'
            : 'The warranty extraction feature is disabled. A Super Admin can enable it under Settings → AI.',
      });
    }

    const hw = await this.prisma.client.asset.findFirst({
      where: { id: asset.id },
      select: { hardwareProfile: { select: { manufacturer: true } } },
    });
    const vendor = detectWarrantyVendor(
      hw?.hardwareProfile?.manufacturer,
      asset.brand,
      asset.model,
      asset.name,
    );

    try {
      const result = await this.ai.extractWarrantyText({
        text,
        serialNumber: asset.serialNumber,
        vendorLabel: vendor?.label ?? null,
      });
      await this.aiConfig.recordUsage({
        companyId: actor.companyId,
        userId: actor.id,
        feature: 'WARRANTY_EXTRACTION',
        provider: result.provider,
        modelName: result.modelName,
        entityType: 'Asset',
        entityId: asset.id,
        confidence: result.confidence,
        durationMs: result.durationMs,
        costUsd: result.costUsd,
        succeeded: true,
        simulated: result.simulated,
      });
      return result;
    } catch (error) {
      const effective = await this.ai.effective().catch(() => null);
      await this.aiConfig.recordUsage({
        companyId: actor.companyId,
        userId: actor.id,
        feature: 'WARRANTY_EXTRACTION',
        provider: effective?.provider ?? 'unknown',
        entityType: 'Asset',
        entityId: asset.id,
        succeeded: false,
        simulated: false,
        failureDetail: (error as Error).message,
      });
      throw error;
    }
  }

  async update(actor: AuthUser, id: string, input: UpdateAssetInput) {
    const before = await this.loadForWrite(actor, id);

    if (input.version !== undefined && input.version !== before.version) {
      throw new AppError(
        'CONCURRENT_MODIFICATION',
        'This asset was changed by someone else. Reload and try again.',
      );
    }

    if (input.assetTag && input.assetTag !== before.assetTag) {
      await this.assertAssetTagFree(actor, input.assetTag, before.id);
    }
    if (input.serialNumber && input.serialNumber !== before.serialNumber) {
      await this.assertSerialAvailable(actor, input.serialNumber, input.duplicateExceptionReason);
    }

    // Status changes go through the state machine even on a general update, so
    // there is no back door around the transition rules - nor around the
    // custody rule: an edit cannot declare an asset assigned any more than the
    // status menu can.
    if (input.status && input.status !== before.status) {
      assertTransition(
        assetStatusMachine,
        await this.effectiveStatusForTransition(id, before.status as AssetStatus),
        input.status,
      );
      await this.assertCustodyMatchesStatus(id, input.status);
    }

    /**
     * v2.90 - the edit form has condition and status as two plain dropdowns,
     * so "Damaged / Good" was one save away. The same rule that governs a
     * damage report governs this: grading something broken takes it out of
     * service, and grading a damaged asset serviceable again is refused
     * rather than guessed at, because "Good" does not name a status.
     */
    const pair = reconcileConditionAndStatus({
      status: before.status as AssetStatus,
      condition: before.condition as AssetCondition,
      nextStatus: input.status ?? null,
      nextCondition: input.condition ?? null,
    });
    if (!pair.ok) throw new AppError('VALIDATION_FAILED', pair.reason);
    // A status the rule supplies still has to be a legal move on the machine.
    if (pair.status && pair.status !== before.status) {
      assertTransition(
        assetStatusMachine,
        await this.effectiveStatusForTransition(id, before.status as AssetStatus),
        pair.status,
      );
    }

    // Price changes never ride along a general edit — they go through setPrice,
    // which enforces the write-once rule. This closes the back door where a role
    // with assets:update but no cost visibility could alter a price blind.
    if (input.purchaseCost !== undefined) {
      this.assertPriceChangeAllowed(actor, before as { purchaseCost?: unknown });
    }

    const { version: _ignored, purchaseCost, macAddress, imei, specs, ...rest } = input;

    // v2.20 - same normalisation and uniqueness rules as create; `before.id` is
    // excluded from the clash check so re-saving an unchanged asset is fine.
    const identity = await this.resolveIdentity(actor, { macAddress, imei }, before.id);
    const nextSpecs =
      specs === undefined
        ? undefined
        : await this.resolveSpecs(
            actor,
            input.subcategoryId !== undefined ? input.subcategoryId : before.subcategoryId,
            specs,
          );

    const after = await this.prisma.client.asset.update({
      where: { id },
      data: {
        ...rest,
        ...(pair.status ? { status: pair.status } : {}),
        ...(pair.condition ? { condition: pair.condition } : {}),
        ...(purchaseCost !== undefined
          ? { purchaseCost: purchaseCost ? new Prisma.Decimal(purchaseCost) : null }
          : {}),
        ...(macAddress !== undefined ? { macAddress: identity.macAddress } : {}),
        ...(imei !== undefined ? { imei: identity.imei } : {}),
        ...(specs !== undefined ? { specs: nextSpecs ?? Prisma.DbNull } : {}),
        updatedById: actor.id,
        version: { increment: 1 },
      },
    });

    await this.audit.recordChange(
      {
        companyId: actor.companyId,
        actorId: actor.id,
        action: AuditAction.ASSET_UPDATED,
        entityType: 'Asset',
        entityId: id,
      },
      before as unknown as Record<string, unknown>,
      after as unknown as Record<string, unknown>,
      AUDITED_FIELDS as unknown as readonly string[],
    );

    if (input.status && input.status !== before.status) {
      await this.recordConditionLog(id, before, after, 'Status changed');
    }

    return this.findOne(actor, id);
  }

  /**
   * Change an asset's status.
   *
   * Normally assets:update. The exception is the person actually holding the
   * thing reporting it broken: the mobile asset screen has offered "Report
   * damage" since v2.x, but employees do not hold assets:update, so the one
   * button meant for the person with the cracked screen answered 403 for them.
   *
   * The exception is deliberately narrow - only the current holder, only
   * DAMAGED. Anything else (disposing of it, marking it available again) is a
   * decision for whoever manages the fleet, and still needs the permission.
   */
  /**
   * Custody statuses cannot be declared, only earned (v2.24).
   *
   * "Assigned" is a statement that somebody holds the device, and the
   * assignment record is what makes it true - it is what "Assigned to" reads,
   * what the holder's My assets lists, and what offboarding checks. A status
   * set to ASSIGNED by hand, with no record behind it, produced an asset that
   * was simultaneously "Assigned" and "Assigned to: Unassigned" - each half
   * reading a different source of truth.
   *
   * The real flows are untouched: assign, return and acknowledge write status
   * and record in one transaction and never pass through here. This guards only
   * the manual paths - the status menu, bulk status, a general edit.
   */
  /**
   * The status the transition rules should reason from (v2.24).
   *
   * A custody status with no assignment behind it - the phantom "Assigned" this
   * release stopped the product creating - still exists on rows made before the
   * guard. The state machine would hold such a row hostage: ASSIGNED does not
   * transition to AVAILABLE, because for a genuinely held asset that must go
   * through Return. But nobody holds this one; semantically it already IS
   * returned. So the transition check treats it as RETURNED, and the row can be
   * repaired with the single obvious edit - set it to Available - instead of a
   * two-step dance through a status that never happened.
   */
  private async effectiveStatusForTransition(
    id: string,
    current: AssetStatus,
  ): Promise<AssetStatus> {
    if (!ASSET_STATUSES_IN_EMPLOYEE_CUSTODY.includes(current)) return current;
    const open = await this.prisma.client.assetAssignment.findFirst({
      where: { assetId: id, returnedAt: null },
      select: { id: true },
    });
    return open ? current : 'RETURNED';
  }

  private async assertCustodyMatchesStatus(id: string, next: AssetStatus): Promise<void> {
    const custody = ASSET_STATUSES_IN_EMPLOYEE_CUSTODY.includes(next);
    const noHolder = ASSET_STATUSES_WITHOUT_HOLDER.includes(next);
    if (!custody && !noHolder) return;

    const open = await this.prisma.client.assetAssignment.findFirst({
      where: { assetId: id, returnedAt: null },
      select: { id: true },
    });

    if (custody && !open) {
      throw new AppError(
        'ILLEGAL_STATE_TRANSITION',
        'Nobody holds this asset, so it cannot be marked as assigned or in use. ' +
          'Use the Assign action instead - it records who has the device.',
      );
    }
    // The mirror image: "returned" while somebody still holds it would leave the
    // assignment open, the holder still shown, and the asset assignable to a
    // second person while the first never gave it back.
    // v2.75 - the same for every status that says nobody has it: Available,
    // In storage, Retired... A laptop back from repair goes to its holder,
    // not to the shelf, unless it is first recorded as returned.
    if (noHolder && open) {
      throw new AppError(
        'ILLEGAL_STATE_TRANSITION',
        'Somebody still holds this asset. Use the Return action instead - it records ' +
          'the hand-back and the condition it came back in.',
      );
    }
  }

  async changeStatus(actor: AuthUser, id: string, status: AssetStatus, reason?: string) {
    const before = await this.loadForWrite(actor, id);

    if (!actor.permissions.includes(PERMISSIONS.ASSETS_UPDATE)) {
      const holdsIt = await this.prisma.client.assetAssignment.findFirst({
        where: { assetId: id, userId: actor.id, returnedAt: null },
        select: { id: true },
      });
      if (!holdsIt || status !== 'DAMAGED') {
        throw AppError.forbidden(
          'Changing this asset needs assets:update. You may report an asset you hold as damaged.',
        );
      }
    }

    assertTransition(
      assetStatusMachine,
      await this.effectiveStatusForTransition(id, before.status as AssetStatus),
      status,
    );
    await this.assertCustodyMatchesStatus(id, status);

    /**
     * v2.90 - the grade follows, through the one shared rule.
     *
     * v2.89 did this here with its own copy of the logic, which left the
     * edit form free to save the contradiction the other way round. Both
     * paths now ask `reconcileConditionAndStatus`, so there is one answer to
     * "can these two disagree?" and it is no.
     */
    const outcome = reconcileConditionAndStatus({
      status: before.status as AssetStatus,
      condition: before.condition as AssetCondition,
      nextStatus: status,
    });
    if (!outcome.ok) throw new AppError('VALIDATION_FAILED', outcome.reason);
    const regrade = outcome.condition ?? null;

    const after = await this.prisma.client.asset.update({
      where: { id },
      data: {
        status,
        ...(regrade ? { condition: regrade } : {}),
        updatedById: actor.id,
        version: { increment: 1 },
      },
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_STATUS_CHANGED,
      entityType: 'Asset',
      entityId: id,
      previousValues: {
        status: before.status,
        ...(regrade ? { condition: before.condition } : {}),
      },
      newValues: { status, ...(regrade ? { condition: regrade } : {}) },
      reason,
    });

    if (status === 'LOST') {
      // v2.18: a missing asset is a high-priority, escalated event.
      await this.notifications.notifyRoles(
        actor.companyId,
        {
          type: 'ASSET_MISSING',
          title: `URGENT: asset reported missing - ${before.assetTag}`,
          body: `${before.name} (${before.assetTag}) has been marked as lost or missing.`,
          linkPath: `/assets/${id}`,
          entityType: 'Asset',
          entityId: id,
          vars: { 'asset.name': before.name, 'asset.asset_tag': before.assetTag },
        },
        { escalate: true, excludeUserIds: [actor.id] },
      );
    }

    await this.recordConditionLog(id, before, after, reason);
    return this.findOne(actor, id);
  }

  /**
   * Applies one status change to many assets. Each asset runs through the same
   * validated single-asset path, so scope, the state machine, and audit logging
   * are identical to changing them one by one. Failures (e.g. an illegal
   * transition for one asset) are collected per-id rather than aborting the whole
   * batch — the caller sees exactly what went through and what didn't.
   */
  async changeStatusBulk(
    actor: AuthUser,
    ids: string[],
    status: AssetStatus,
    reason?: string,
  ): Promise<{ succeeded: string[]; failed: { id: string; reason: string }[] }> {
    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];

    // De-duplicate so a repeated id can't be double-counted.
    for (const id of [...new Set(ids)]) {
      try {
        await this.changeStatus(actor, id, status, reason);
        succeeded.push(id);
      } catch (error) {
        failed.push({
          id,
          reason:
            error instanceof IllegalTransitionError && error.machine === 'AssetStatus'
              ? describeAssetStatusRefusal(error.from as AssetStatus, error.to as AssetStatus)
              : error instanceof AppError || error instanceof IllegalTransitionError
                ? error.message
                : 'Could not update this asset',
        });
      }
    }

    return { succeeded, failed };
  }

  /**
   * v3.24 - several returns in one call, from the list's selection.
   *
   * Each id goes through return() unchanged, so custody, the state machine
   * and the audit trail are exactly what a single return produces; this only
   * adds the loop and the per-id outcome. An asset nobody holds comes back as
   * a failure with return()'s own reason rather than stopping the batch.
   */
  async returnBulk(
    actor: AuthUser,
    input: BulkReturnAssetsInput,
  ): Promise<{ succeeded: string[]; failed: { id: string; reason: string }[] }> {
    const { ids, ...each } = input;
    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];

    for (const id of [...new Set(ids)]) {
      try {
        await this.return(actor, id, each);
        succeeded.push(id);
      } catch (error) {
        failed.push({
          id,
          reason:
            error instanceof IllegalTransitionError && error.machine === 'AssetStatus'
              ? describeAssetStatusRefusal(error.from as AssetStatus, error.to as AssetStatus)
              : error instanceof AppError || error instanceof IllegalTransitionError
                ? error.message
                : 'Could not return this asset',
        });
      }
    }

    return { succeeded, failed };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Assignment and return (spec section 12)
  // ───────────────────────────────────────────────────────────────────────────

  async assign(actor: AuthUser, id: string, input: AssignAssetInput) {
    const asset = await this.loadForWrite(actor, id);

    if (asset.trackingType !== 'INDIVIDUAL') {
      throw new AppError(
        'VALIDATION_FAILED',
        'Quantity-tracked stock is issued, not assigned. Use an inventory transaction.',
      );
    }
    if (!ASSET_STATUSES_ASSIGNABLE.includes(asset.status as AssetStatus)) {
      throw new AppError(
        'ILLEGAL_STATE_TRANSITION',
        `An asset that is ${asset.status} cannot be assigned. It must be available or reserved.`,
      );
    }

    const recipient = await this.prisma.client.user.findFirst({
      where: { id: input.userId, companyId: actor.companyId },
    });
    if (!recipient) throw AppError.notFound('User', input.userId);

    // One transaction: the assignment row, the asset's denormalised assignee and
    // its status must never disagree, which is exactly what a partial failure
    // here would produce.
    const assignment = await this.prisma.client.$transaction(async (tx) => {
      const created = await tx.assetAssignment.create({
        data: {
          assetId: id,
          userId: input.userId,
          assignedById: actor.id,
          expectedReturnAt: input.expectedReturnAt ?? null,
          conditionOut: input.conditionOut,
          accessoriesIssued: input.accessoriesIssued ?? null,
          notes: input.notes ?? null,
          createdById: actor.id,
        },
      });

      await tx.asset.update({
        where: { id },
        data: {
          status: 'ASSIGNED',
          assignedUserId: input.userId,
          assignmentDate: created.assignedAt,
          expectedReturnDate: input.expectedReturnAt ?? null,
          condition: input.conditionOut,
          updatedById: actor.id,
          version: { increment: 1 },
        },
      });

      return created;
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSIGNMENT_CREATED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { status: asset.status, assignedUserId: asset.assignedUserId },
      newValues: { status: 'ASSIGNED', assignedUserId: input.userId, assignmentId: assignment.id },
    });

    await this.announceAssignment({
      companyId: actor.companyId,
      userId: input.userId,
      assetId: id,
      assetTag: asset.assetTag,
      assetName: asset.name,
      expectedReturnAt: input.expectedReturnAt ?? null,
    });

    return this.findOne(actor, id);
  }

  /**
   * Tells the new holder a device is theirs (spec section 19).
   *
   * ASSET_ASSIGNED is a mandatory notification and nothing had ever emitted it:
   * an asset could be booked out against someone's name without that person
   * being told, which makes the receipt confirmation we then chase them for
   * unanswerable. Failures are logged, not thrown - the handover has already
   * committed, and losing a message is not a reason to claim it did not happen.
   */
  private async announceAssignment(input: {
    companyId: string;
    userId: string;
    assetId: string;
    assetTag: string;
    assetName: string;
    expectedReturnAt: Date | null;
  }): Promise<void> {
    const due = input.expectedReturnAt
      ? ` Please return it by ${input.expectedReturnAt.toDateString()}.`
      : '';
    try {
      await this.notifications.notify({
        companyId: input.companyId,
        userId: input.userId,
        type: 'ASSET_ASSIGNED',
        title: `${input.assetName} is now assigned to you`,
        body: `${input.assetTag} has been issued to you.${due} Please confirm you have received it.`,
        linkPath: '/my-assets',
        entityType: 'Asset',
        entityId: input.assetId,
        // v2.78 - Confirm receipt on the phone's notification.
        push: { categoryId: PUSH_CATEGORY.receipt, data: { assetId: input.assetId } },
      });
    } catch (error) {
      this.logger.error(
        `Assigned ${input.assetTag} but could not notify ${input.userId}: ${(error as Error).message}`,
      );
    }
  }

  /** Employee confirms receipt (spec section 12: capture acknowledgment). */
  async acknowledgeAssignment(actor: AuthUser, assignmentId: string) {
    const assignment = await this.prisma.client.assetAssignment.findFirst({
      where: { id: assignmentId, asset: tenantFilter(actor) },
    });
    if (!assignment) throw AppError.notFound('Assignment', assignmentId);

    // Only the holder may confirm receipt. An administrator acknowledging on
    // someone's behalf would make the record worthless as evidence.
    if (assignment.userId !== actor.id) {
      throw AppError.forbidden('Only the assignee can confirm receipt of an asset');
    }
    if (assignment.acknowledgedAt) return { acknowledgedAt: assignment.acknowledgedAt };

    const updated = await this.prisma.client.assetAssignment.update({
      where: { id: assignmentId },
      data: {
        acknowledgedAt: new Date(),
        acknowledgementMethod: 'IN_APP',
        acknowledgementIp: null,
        updatedById: actor.id,
      },
    });

    await this.prisma.client.asset.update({
      where: { id: assignment.assetId },
      data: { status: 'IN_USE', updatedById: actor.id, version: { increment: 1 } },
    });

    // The acknowledgement is the evidence that a device reached a person, and
    // it was the one custody event that left no audit trail. A receipt nobody
    // can produce later is not a receipt.
    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.RECEIPT_ACKNOWLEDGED,
      entityType: 'Asset',
      entityId: assignment.assetId,
      newValues: {
        assignmentId: assignment.id,
        acknowledgedAt: updated.acknowledgedAt,
        method: 'IN_APP',
      },
    });

    return { acknowledgedAt: updated.acknowledgedAt };
  }

  async return(actor: AuthUser, id: string, input: ReturnAssetInput) {
    const asset = await this.loadForWrite(actor, id);

    const open = await this.openAssignmentFor(actor, asset);
    if (!open) {
      throw new AppError('VALIDATION_FAILED', 'This asset has no open assignment to return');
    }

    assertTransition(assetStatusMachine, asset.status as AssetStatus, 'RETURNED');
    assertTransition(assetStatusMachine, 'RETURNED', input.resultingStatus);

    await this.prisma.client.$transaction(async (tx) => {
      const now = new Date();
      await tx.assetAssignment.update({
        where: { id: open.id },
        data: { returnedAt: now, updatedById: actor.id },
      });
      await tx.assetReturn.create({
        data: {
          assignmentId: open.id,
          returnedAt: now,
          receivedById: actor.id,
          conditionIn: input.conditionIn,
          missingAccessories: input.missingAccessories ?? null,
          damageNotes: input.damageNotes ?? null,
          resultingStatus: input.resultingStatus,
          notes: input.notes ?? null,
          createdById: actor.id,
        },
      });
      await tx.asset.update({
        where: { id },
        data: {
          status: input.resultingStatus,
          condition: input.conditionIn,
          assignedUserId: null,
          assignmentDate: null,
          expectedReturnDate: null,
          updatedById: actor.id,
          version: { increment: 1 },
        },
      });
      await tx.assetConditionLog.create({
        data: {
          assetId: id,
          previousCondition: asset.condition,
          newCondition: input.conditionIn,
          previousStatus: asset.status,
          newStatus: input.resultingStatus,
          reason: 'Returned',
          createdById: actor.id,
        },
      });
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSIGNMENT_RETURNED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { status: asset.status, assignedUserId: asset.assignedUserId },
      newValues: { status: input.resultingStatus, conditionIn: input.conditionIn },
    });

    // v2.18: role-routed heads-up that stock changed.
    await this.notifications.notifyRoles(actor.companyId, {
      type: 'ASSET_RETURNED',
      title: `Asset returned: ${asset.name}`,
      body: `${asset.assetTag} was returned and is back in stock.`,
      linkPath: `/assets/${id}`,
      entityType: 'Asset',
      entityId: id,
      vars: { 'asset.name': asset.name, 'asset.asset_tag': asset.assetTag },
      emailRows: [
        ['Asset', asset.name],
        ['Asset tag', asset.assetTag],
        ['Returned', new Date().toISOString().slice(0, 10)],
      ],
    });

    return this.findOne(actor, id);
  }

  /**
   * Change or clear the return date of the loan that is out (v3.28).
   *
   * The date could only be set at hand-over. One typed by mistake - a phone
   * "due back" a year after its purchase date - could never be taken back
   * short of returning and re-issuing the device, and the overdue sweep sent
   * its reminder every day meanwhile. The open assignment and the asset's
   * copy move together, and the change is audited like any custody edit.
   */
  async setReturnDate(actor: AuthUser, id: string, input: SetReturnDateInput) {
    const asset = await this.loadForWrite(actor, id);
    const open = await this.openAssignmentFor(actor, asset);
    if (!open) {
      throw new AppError('VALIDATION_FAILED', 'Nobody holds this asset, so it has no return date', {
        detail:
          'Nobody holds this asset, so it has no return date. Assign it first; the return date belongs to the loan.',
      });
    }
    const next = input.expectedReturnAt;
    const previous = open.expectedReturnAt;
    if ((previous?.getTime() ?? null) === (next?.getTime() ?? null)) return this.findOne(actor, id);

    await this.prisma.client.$transaction(async (tx) => {
      await tx.assetAssignment.update({
        where: { id: open.id },
        data: { expectedReturnAt: next, updatedById: actor.id },
      });
      await tx.asset.update({
        where: { id },
        data: { expectedReturnDate: next, updatedById: actor.id, version: { increment: 1 } },
      });
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_UPDATED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { expectedReturnAt: previous?.toISOString() ?? null, assignmentId: open.id },
      newValues: { expectedReturnAt: next?.toISOString() ?? null, assignmentId: open.id },
    });

    return this.findOne(actor, id);
  }

  /**
   * Hand a device from its current holder straight to the next one (v2.15).
   *
   * The same two records a return and an assignment would write, in ONE
   * transaction. Doing it as two API calls left a window where the asset
   * belonged to nobody - and if the second call failed, a device that was
   * meant to move had simply vanished from its owner instead.
   *
   * The intermediate RETURNED status is asserted exactly as the two-step path
   * does, so an asset that may not be returned may not be reassigned either.
   */
  async reassign(actor: AuthUser, id: string, input: ReassignAssetInput) {
    const asset = await this.loadForWrite(actor, id);

    const open = await this.openAssignmentFor(actor, asset);
    if (!open) {
      throw new AppError(
        'VALIDATION_FAILED',
        'This asset is not assigned to anyone. Assign it instead of reassigning it.',
      );
    }
    if (open.userId === input.userId) {
      throw new AppError('VALIDATION_FAILED', 'That person already holds this asset');
    }

    const recipient = await this.prisma.client.user.findFirst({
      where: { id: input.userId, companyId: actor.companyId, deletedAt: null },
      select: { id: true },
    });
    if (!recipient) throw AppError.notFound('User', input.userId);

    // Every hop is checked before anything is written. A handover is the same
    // journey the two-call flow makes - back to the shelf, then out again - so
    // it walks the same three transitions rather than teaching the state
    // machine a shortcut that would let any returned asset skip availability.
    assertTransition(assetStatusMachine, asset.status as AssetStatus, 'RETURNED');
    assertTransition(assetStatusMachine, 'RETURNED', 'AVAILABLE');
    assertTransition(assetStatusMachine, 'AVAILABLE', 'ASSIGNED');

    const conditionOut = input.conditionOut ?? input.conditionIn;

    await this.prisma.client.$transaction(async (tx) => {
      const now = new Date();

      // 1. Close the outgoing holder's assignment with a real return record,
      //    so the previous custody is as well documented as any other return.
      await tx.assetAssignment.update({
        where: { id: open.id },
        data: { returnedAt: now, updatedById: actor.id },
      });
      await tx.assetReturn.create({
        data: {
          assignmentId: open.id,
          returnedAt: now,
          receivedById: actor.id,
          conditionIn: input.conditionIn,
          damageNotes: input.damageNotes ?? null,
          resultingStatus: 'ASSIGNED',
          notes: input.notes ?? null,
          createdById: actor.id,
        },
      });

      // 2. Open the incoming holder's assignment.
      await tx.assetAssignment.create({
        data: {
          assetId: id,
          userId: input.userId,
          assignedById: actor.id,
          assignedAt: now,
          expectedReturnAt: input.expectedReturnAt ?? null,
          conditionOut,
          accessoriesIssued: input.accessoriesIssued ?? null,
          notes: input.notes ?? null,
          createdById: actor.id,
        },
      });

      await tx.asset.update({
        where: { id },
        data: {
          status: 'ASSIGNED',
          condition: conditionOut,
          assignedUserId: input.userId,
          assignmentDate: now,
          expectedReturnDate: input.expectedReturnAt ?? null,
          updatedById: actor.id,
          version: { increment: 1 },
        },
      });

      await tx.assetConditionLog.create({
        data: {
          assetId: id,
          previousCondition: asset.condition,
          newCondition: conditionOut,
          previousStatus: asset.status,
          newStatus: 'ASSIGNED',
          reason: 'Reassigned',
          createdById: actor.id,
        },
      });
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_TRANSFERRED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { assignedUserId: open.userId, status: asset.status },
      newValues: {
        assignedUserId: input.userId,
        status: 'ASSIGNED',
        conditionIn: input.conditionIn,
      },
      reason: 'Reassigned directly to a new holder',
    });

    await this.announceAssignment({
      companyId: actor.companyId,
      userId: input.userId,
      assetId: id,
      assetTag: asset.assetTag,
      assetName: asset.name,
      expectedReturnAt: input.expectedReturnAt ?? null,
    });

    return this.findOne(actor, id);
  }

  /**
   * Records an asset's end of life (spec section 22, v2.15).
   *
   * A disposal is recorded, never a delete: the DisposalRecord carries the
   * method, date, recipient and reason, and the asset row stays for its
   * history. The unique assetId on the record is what makes "disposed twice"
   * structurally impossible rather than merely checked.
   */
  /**
   * Remove a record that should never have existed (v2.23).
   *
   * A spreadsheet import creates whatever the spreadsheet said, mistakes
   * included: duplicate monitors, a typo saved as an asset, kit that turned out
   * to belong to somebody personally. Until now the only way to get rid of one
   * was to dispose of it, which writes a disposal into the device's history and
   * the reports - a fictional event, for a device that was never there.
   *
   * Soft, not destructive: the row keeps its history and can be brought back by
   * clearing deletedAt, and every read in the app already filters on it. An open
   * assignment is closed at the same time, because leaving one behind would show
   * a person still holding a record that no longer exists.
   */
  async softDelete(actor: AuthUser, id: string, reason?: string) {
    // Reads are filtered to deletedAt: null globally, so a second delete never
    // gets here - loadForWrite raises 404, which is the honest answer for
    // removing something that is already gone.
    const asset = await this.loadForWrite(actor, id);

    await this.prisma.client.$transaction(async (tx) => {
      await tx.assetAssignment.updateMany({
        where: { assetId: id, returnedAt: null },
        data: { returnedAt: new Date() },
      });
      await tx.asset.update({
        where: { id },
        data: { deletedAt: new Date(), updatedById: actor.id, version: { increment: 1 } },
      });
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_UPDATED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { assetTag: asset.assetTag, name: asset.name, deletedAt: null },
      newValues: { deletedAt: new Date().toISOString() },
      // The trail has to say this was a deletion, not another edit: the enum has
      // no ASSET_DELETED, and inventing one is a migration for every tenant.
      reason: reason ? `Deleted: ${reason}` : 'Deleted as an incorrect record',
    });

    return { id, deleted: true };
  }

  /**
   * v3.18 - the single delete, applied to a selection. Each id goes through
   * softDelete itself, so scope, the closing of open assignments and the
   * audit line are identical to deleting them one by one; a failure for one
   * (already gone, not in this company) is reported, not fatal to the rest.
   */
  async softDeleteBulk(
    actor: AuthUser,
    ids: string[],
    reason?: string,
  ): Promise<{ succeeded: string[]; failed: { id: string; reason: string }[] }> {
    const succeeded: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    for (const id of [...new Set(ids)]) {
      try {
        await this.softDelete(actor, id, reason);
        succeeded.push(id);
      } catch (error) {
        failed.push({
          id,
          reason: error instanceof AppError ? error.message : 'Could not delete this asset',
        });
      }
    }
    return { succeeded, failed };
  }

  async dispose(actor: AuthUser, id: string, input: DisposeAssetInput) {
    const asset = await this.loadForWrite(actor, id);

    // Custody first. Disposing a device someone still holds would write a
    // clean-looking record over an unreturned laptop.
    const open = await this.prisma.client.assetAssignment.findFirst({
      where: { assetId: id, returnedAt: null },
      select: { id: true },
    });
    if (open) {
      throw new AppError(
        'VALIDATION_FAILED',
        'This asset is still assigned to someone. Record its return before disposing of it.',
      );
    }

    // DONATED is its own terminal state; everything else lands in DISPOSED.
    const target: AssetStatus = input.method === 'DONATED' ? 'DONATED' : 'DISPOSED';
    assertTransition(assetStatusMachine, asset.status as AssetStatus, target);

    if (input.disposedAt.getTime() > Date.now() + 86_400_000) {
      throw new AppError('VALIDATION_FAILED', 'The disposal date cannot be in the future');
    }

    // Proceeds with no currency are in the company's own. This defaulted to
    // USD, so an Indian company's scrap sale was recorded as dollars from both
    // apps, neither of which sends a currency.
    const currency = input.proceeds
      ? (input.currency ??
        (
          await this.prisma.client.company.findUniqueOrThrow({
            where: { id: actor.companyId },
            select: { baseCurrency: true },
          })
        ).baseCurrency)
      : null;

    await this.prisma.client.$transaction(async (tx) => {
      await tx.disposalRecord.create({
        data: {
          assetId: id,
          method: input.method,
          disposedAt: input.disposedAt,
          proceeds: input.proceeds ?? null,
          currency,
          recipient: input.recipient ?? null,
          reason: input.reason,
          approvedById: actor.id,
          createdById: actor.id,
        },
      });

      await tx.asset.update({
        where: { id },
        data: { status: target, updatedById: actor.id, version: { increment: 1 } },
      });

      await tx.assetConditionLog.create({
        data: {
          assetId: id,
          previousCondition: asset.condition,
          newCondition: asset.condition,
          previousStatus: asset.status,
          newStatus: target,
          reason: `Disposed: ${input.method.toLowerCase().replace(/_/g, ' ')}`,
          createdById: actor.id,
        },
      });
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.DISPOSAL_RECORDED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { status: asset.status },
      newValues: {
        status: target,
        method: input.method,
        disposedAt: input.disposedAt,
        recipient: input.recipient ?? null,
        // Proceeds belong in the audit log - it is the record a disposal
        // dispute reaches for, and its readers already hold audit:read.
        proceeds: input.proceeds ?? null,
      },
      reason: input.reason,
    });

    return this.findOne(actor, id);
  }

  /**
   * Sends an asset to another office (v2.15 Phase 2d).
   *
   * AssetTransfer existed in the schema from v1 and nothing ever wrote a row;
   * IN_TRANSIT was a status no code path could reach. An office move was a
   * silent officeId edit - the asset was never "between" anywhere, which is
   * precisely where equipment disappears.
   *
   * The asset stays attributed to the origin office until the destination
   * confirms arrival: a laptop in a courier van is not at either site.
   */
  async transfer(actor: AuthUser, id: string, input: TransferAssetInput) {
    const asset = await this.loadForWrite(actor, id);

    const open = await this.prisma.client.assetAssignment.findFirst({
      where: { assetId: id, returnedAt: null },
      select: { id: true },
    });
    if (open) {
      throw new AppError(
        'VALIDATION_FAILED',
        'This asset is assigned to someone. Office transfers move stock; a person changing offices keeps their equipment through their own record.',
      );
    }
    if (asset.officeId === input.toOfficeId) {
      throw new AppError('VALIDATION_FAILED', 'The asset is already at that office');
    }

    const destination = await this.prisma.client.office.findFirst({
      where: { id: input.toOfficeId, companyId: actor.companyId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!destination) throw AppError.notFound('Office', input.toOfficeId);

    assertTransition(assetStatusMachine, asset.status as AssetStatus, 'IN_TRANSIT');

    await this.prisma.client.$transaction(async (tx) => {
      await tx.assetTransfer.create({
        data: {
          assetId: id,
          transferType: 'OFFICE',
          fromOfficeId: asset.officeId,
          toOfficeId: input.toOfficeId,
          reason: input.reason ?? null,
          notes: input.notes ?? null,
          condition: asset.condition,
          approvedById: actor.id,
          createdById: actor.id,
        },
      });
      await tx.asset.update({
        where: { id },
        data: { status: 'IN_TRANSIT', updatedById: actor.id, version: { increment: 1 } },
      });
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_TRANSFERRED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { status: asset.status, officeId: asset.officeId },
      newValues: { status: 'IN_TRANSIT', toOfficeId: input.toOfficeId },
      reason: input.reason ?? `Dispatched to ${destination.name}`,
    });

    // v2.18: transfers are visible to the configured roles, not just parties.
    await this.notifications.notifyRoles(
      actor.companyId,
      {
        type: 'ASSET_TRANSFERRED',
        title: `Asset transfer: ${asset.name}`,
        body: `${asset.assetTag} is being transferred.`,
        linkPath: `/assets/${id}`,
        entityType: 'Asset',
        entityId: id,
        vars: { 'asset.name': asset.name, 'asset.asset_tag': asset.assetTag },
      },
      { excludeUserIds: [actor.id] },
    );

    return this.findOne(actor, id);
  }

  /** Destination confirms arrival; only now does the officeId change hands. */
  async receiveTransfer(actor: AuthUser, id: string, input: ReceiveTransferInput) {
    const asset = await this.loadForWrite(actor, id);

    const transfer = await this.prisma.client.assetTransfer.findFirst({
      where: { assetId: id, receivedAt: null, transferType: 'OFFICE' },
      orderBy: { transferredAt: 'desc' },
      select: { id: true, toOfficeId: true },
    });
    if (!transfer || !transfer.toOfficeId) {
      throw new AppError('VALIDATION_FAILED', 'This asset has no transfer waiting to be received');
    }

    assertTransition(assetStatusMachine, asset.status as AssetStatus, input.resultingStatus);

    const now = new Date();
    await this.prisma.client.$transaction(async (tx) => {
      await tx.assetTransfer.update({
        where: { id: transfer.id },
        data: { receivedAt: now, receivedById: actor.id },
      });
      await tx.asset.update({
        where: { id },
        data: {
          status: input.resultingStatus,
          officeId: transfer.toOfficeId,
          // Rooms belong to offices; the old room does not exist at the new site.
          roomId: null,
          updatedById: actor.id,
          version: { increment: 1 },
        },
      });
    });

    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_TRANSFERRED,
      entityType: 'Asset',
      entityId: id,
      previousValues: { status: asset.status, officeId: asset.officeId },
      newValues: { status: input.resultingStatus, officeId: transfer.toOfficeId, receivedAt: now },
      reason: 'Arrival confirmed at destination office',
    });

    return this.findOne(actor, id);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Helpers
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Loads an asset for mutation.
   *
   * Deliberately uses the tenant filter rather than the scope filter: a write is
   * already gated by a permission, and scoping it would let an employee's OWN
   * scope silently authorise editing their own asset.
   */
  /**
   * The handover a return closes or a hand-over moves (v2.74).
   *
   * An asset that names a holder but has no open assignment row - what both
   * importers produced, see custody-record.ts - gets the missing row written
   * here, at the moment somebody needs it, instead of refusing with "no open
   * assignment" against a page that plainly says who holds the unit. An asset
   * with no holder still answers null, and its callers refuse as before.
   */
  private async openAssignmentFor(actor: AuthUser, asset: Asset) {
    const find = () =>
      this.prisma.client.assetAssignment.findFirst({
        where: { assetId: asset.id, returnedAt: null },
        orderBy: { assignedAt: 'desc' },
      });
    const open = await find();
    if (open || !asset.assignedUserId) return open;

    const healed = await ensureOpenAssignment(this.prisma.client, {
      assetId: asset.id,
      userId: asset.assignedUserId,
      condition: asset.condition,
      assignedAt: asset.assignmentDate ?? asset.createdAt,
      actorId: actor.id,
    });
    await this.audit.record({
      companyId: actor.companyId,
      actorId: actor.id,
      action: AuditAction.ASSET_UPDATED,
      entityType: 'Asset',
      entityId: asset.id,
      newValues: { custodyRecordRestored: healed.id, asset: asset.assetTag },
    });
    return find();
  }

  private async loadForWrite(actor: AuthUser, id: string): Promise<Asset> {
    const asset = await this.prisma.client.asset.findFirst({
      where: { id, ...tenantFilter(actor) },
    });
    if (!asset) throw AppError.notFound('Asset', id);
    return asset;
  }

  /**
   * v2.20 - normalise MAC/IMEI and refuse a clash inside the company.
   *
   * The database has unique indexes on both, so this check is belt-and-braces:
   * its job is to turn a would-be Prisma P2002 into a message naming the asset
   * that already holds the value, which is what the person actually needs.
   */
  private async resolveIdentity(
    actor: AuthUser,
    input: { macAddress?: string | null; imei?: string | null },
    excludeAssetId: string | null,
  ): Promise<{ macAddress: string | null; imei: string | null }> {
    const macAddress = normalizeMacAddress(input.macAddress ?? null);
    const imei = normalizeImei(input.imei ?? null);

    // A value that was supplied but did not survive normalisation is malformed;
    // silently storing null would lose the operator's input without telling them.
    if (input.macAddress && !macAddress) {
      throw new AppError('VALIDATION_FAILED', 'MAC address must be 12 hexadecimal digits');
    }
    if (input.imei && !imei) {
      throw new AppError('VALIDATION_FAILED', 'IMEI must be 14-16 digits');
    }

    for (const [field, value, label] of [
      ['macAddress', macAddress, 'MAC address'],
      ['imei', imei, 'IMEI'],
    ] as const) {
      if (!value) continue;
      const clash = await this.prisma.client.asset.findFirst({
        where: {
          companyId: actor.companyId,
          [field]: value,
          ...(excludeAssetId ? { id: { not: excludeAssetId } } : {}),
        },
        select: { id: true, assetTag: true, name: true },
      });
      if (clash) {
        const named = await this.nameable(actor, clash);
        throw new AppError('CONFLICT', `${label} ${value} is already on another asset`, {
          // The tag belongs in the detail too: it is what the reader needs to go
          // and find the other asset, and only the detail reaches the screen -
          // when the reader is allowed to see that asset at all.
          detail: named
            ? `${named.name} (${named.assetTag}) already carries this ${label}. Every ${label} identifies exactly one asset.`
            : `Another asset in your company already carries this ${label}. Every ${label} identifies exactly one asset.`,
          fieldErrors: [{ path: field, message: 'Already used by another asset' }],
        });
      }
    }

    return { macAddress, imei };
  }

  /**
   * v2.20 - keep only the fields the chosen type declares. The type catalogue
   * lives in the domain package, so the form and the API agree by construction
   * and an unexpected key can never reach the column.
   */
  private async resolveSpecs(
    actor: AuthUser,
    subcategoryId: string | null,
    specs: Record<string, string> | null | undefined,
  ): Promise<Record<string, string> | undefined> {
    if (!specs || Object.keys(specs).length === 0 || !subcategoryId) return undefined;
    const subcategory = await this.prisma.client.subcategory.findFirst({
      where: { id: subcategoryId, category: { companyId: actor.companyId } },
      select: { key: true },
    });
    return sanitizeAssetSpecs(subcategory?.key, specs);
  }

  private async assertSerialAvailable(
    actor: AuthUser,
    serialNumber: string,
    exceptionReason: string | undefined,
  ): Promise<void> {
    // Live rows only (the default read filter): a deleted asset no longer
    // reserves its serial - see migration 20261104100000.
    const existing = await this.prisma.client.asset.findFirst({
      where: { companyId: actor.companyId, serialNumber },
      select: { id: true, assetTag: true, name: true, status: true },
    });
    if (!existing) return;

    if (!exceptionReason) {
      throw identityClash(
        'serialNumber',
        'Serial number',
        serialNumber,
        await this.nameable(actor, existing),
        {
          afterwards:
            'If two units really do carry the same serial, an administrator can record a documented exception.',
        },
      );
    }

    if (!actor.permissions.includes(PERMISSIONS.ASSETS_UPDATE)) {
      throw AppError.forbidden('You are not authorised to record a duplicate-serial exception');
    }
  }

  /**
   * v3.16 - the asset tag, checked by name before the database refuses it.
   *
   * The owner's report: "A record with these values already exists" on a new
   * webcam, because its tag was on another asset. The database knew which
   * value clashed and the screen could not say. Now the message names the
   * other asset and the form highlights the box. Live rows only: a deleted
   * asset's tag is free again.
   */
  private async assertAssetTagFree(
    actor: AuthUser,
    assetTag: string,
    excludeAssetId: string | null,
  ): Promise<void> {
    const existing = await this.prisma.client.asset.findFirst({
      where: {
        companyId: actor.companyId,
        assetTag,
        ...(excludeAssetId ? { id: { not: excludeAssetId } } : {}),
      },
      select: { id: true, assetTag: true, name: true, status: true },
    });
    if (!existing) return;
    throw identityClash('assetTag', 'Asset tag', assetTag, await this.nameable(actor, existing), {
      afterwards: 'Choose a different tag for this one.',
    });
  }

  /**
   * The clashing asset, if the caller is allowed to see it - otherwise null,
   * and the refusal says "another asset" without naming it. Uniqueness is
   * per company but reading is per scope; a department-scoped user must not
   * be able to list another department's equipment by guessing tags.
   */
  private async nameable<T extends { id: string }>(
    actor: AuthUser,
    existing: T,
  ): Promise<T | null> {
    const visible = await this.prisma.client.asset.findFirst({
      where: { id: existing.id, ...assetScopeFilter(actor) },
      select: { id: true },
    });
    return visible ? existing : null;
  }

  private async recordConditionLog(
    assetId: string,
    before: Asset,
    after: Asset,
    reason?: string,
  ): Promise<void> {
    await this.prisma.client.assetConditionLog.create({
      data: {
        assetId,
        previousStatus: before.status,
        newStatus: after.status,
        previousCondition: before.condition,
        newCondition: after.condition,
        reason: reason ?? null,
        createdById: after.updatedById,
      },
    });
  }
}

/**
 * The refusal when an identity value (tag, serial) is already on another
 * asset: the code the clients key on, a message naming the other asset, and
 * the field to highlight. An asset that has left service still holds its
 * values - the message says so, because "already used by a laptop we
 * scrapped" is a different thing to do about than "used by Banti's camera".
 */
function identityClash(
  path: 'assetTag' | 'serialNumber',
  label: string,
  value: string,
  /** Null when the caller may not see the clashing asset: it stays unnamed. */
  existing: { assetTag: string; name: string; status: string } | null,
  options: { afterwards: string },
): AppError {
  const left = !existing
    ? ''
    : existing.status === 'DISPOSED' || existing.status === 'DONATED'
      ? ', which has been disposed of'
      : existing.status === 'RETIRED'
        ? ', which is retired'
        : '';
  const code = path === 'assetTag' ? 'DUPLICATE_ASSET_TAG' : 'DUPLICATE_SERIAL_NUMBER';
  const who = existing
    ? `${existing.name} (${existing.assetTag})`
    : 'another asset in your company';
  const message = `${label} ${value} is already used by ${who}`;
  return new AppError(code, message, {
    detail: `${message}${left}. ${options.afterwards}`,
    fieldErrors: [{ path, message: `Already used by ${who}` }],
  });
}
