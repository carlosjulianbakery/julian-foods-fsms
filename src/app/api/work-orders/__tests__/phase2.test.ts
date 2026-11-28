/**
 * Maintenance Work Orders, phase 2: attachments, the PDF, the CSV export and notifications.
 * Real routes and server functions over the in-memory database; Blob storage is mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { NextRequest } from "next/server";

const blob = vi.hoisted(() => ({ stored: new Map<string, string>(), tokens: [] as unknown[], deleted: [] as string[], failDelete: false }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../quality/__tests__/memdb"); return { prisma: makePrisma() }; });
// Vercel Blob is mocked: a private store that only `get` can read, a token step that runs the route's own check, and `del`
vi.mock("@vercel/blob", () => ({
  get: vi.fn(async (url: string, opts: { access: string }) => (opts.access === "private" && blob.stored.has(url) ? { stream: new Response(blob.stored.get(url)!).body, blob: { contentType: "application/octet-stream" } } : null)),
  del: vi.fn(async (url: string) => { if (blob.failDelete) throw new Error("store unreachable"); blob.deleted.push(url); blob.stored.delete(url); }),
  put: vi.fn(),
}));
vi.mock("@vercel/blob/client", () => ({
  handleUpload: vi.fn(async ({ body, onBeforeGenerateToken }: { body: { payload: { pathname: string; clientPayload: string | null } }; onBeforeGenerateToken: (p: string, c: string | null, m: boolean) => Promise<unknown> }) => {
    const options = await onBeforeGenerateToken(body.payload.pathname, body.payload.clientPayload, false);
    blob.tokens.push(options);
    return { type: "blob.generate-client-token", clientToken: "short-lived-token" };
  }),
}));

import { getServerSession } from "next-auth";
import { db, resetDb, seed, table } from "../../quality/__tests__/memdb";
import { POST as CREATE } from "@/app/api/work-orders/route";
import { GET as READ, PATCH as SAVE } from "@/app/api/work-orders/[id]/route";
import { POST as ASSIGN } from "@/app/api/work-orders/[id]/assign/route";
import { POST as START } from "@/app/api/work-orders/[id]/start/route";
import { POST as COMPLETE } from "@/app/api/work-orders/[id]/complete/route";
import { POST as CANCEL } from "@/app/api/work-orders/[id]/cancel/route";
import { POST as TOKEN } from "@/app/api/work-orders/[id]/attachments/upload-token/route";
import { POST as ATTACH } from "@/app/api/work-orders/[id]/attachments/route";
import { GET as FILE, DELETE as REMOVE } from "@/app/api/work-orders/[id]/attachments/[attachmentId]/route";
import { GET as PDF } from "@/app/api/work-orders/[id]/pdf/route";
import { GET as EXPORT } from "@/app/api/work-orders/export/route";
import { GET as NOTIFICATIONS } from "@/app/api/notifications/route";
import { notifyUser } from "@/lib/notify";
import { sendReminders } from "@/lib/task-reminders";
import { CSV_BOM } from "@/lib/quality-export";
import { workOrderExportHref } from "@/lib/work-orders-export";
import { filterWorkOrders, notificationHref, woNotificationKey, type WorkOrderFilters, type WorkOrderRow } from "@/lib/work-orders";
import { GET as LIST } from "@/app/api/work-orders/route";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const USERS: Json = {
  carlos: { name: "Carlos Gomory", role: "ADMIN" }, chris: { name: "Chris Pence", role: "ADMIN" }, hugo: { name: "Hugo Ayala", role: "SUPERVISOR" }, ivan: { name: "Ivan Diaz", role: "SUPERVISOR" },
  // No employee role exists in the app yet. These fixtures stand for one, to prove the "own or assigned only" rules.
  emma: { name: "Emma Requester", role: "EMPLOYEE" }, eric: { name: "Eric Assignee", role: "EMPLOYEE" }, eve: { name: "Eve Unrelated", role: "EMPLOYEE" },
};
const as = (id: string | null) => session.mockResolvedValue(id ? { user: { id, role: USERS[id]?.role ?? "SUPERVISOR", name: USERS[id]?.name ?? id, email: `${id}@example.com` } } : null);
const req = (method: string, body?: unknown, url = "http://localhost/api/work-orders") => new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const tick = () => at(new Date(Date.now() + 60_000).toISOString());
const call = async (r: Promise<Response>): Promise<[number, Json]> => { const res = await r; return [res.status, await res.json()]; };
const ctx = (id: string) => ({ params: { id } });
const fctx = (id: string, attachmentId: string) => ({ params: { id, attachmentId } });
const wo = (id: string) => table("workOrder").find((r) => r.id === id)!;
const stamp = (id: string) => wo(id).updatedAt.toISOString();
const events = (id: string) => table("workOrderEvent").filter((e) => e.workOrderId === id);
const files = (id: string) => table("workOrderAttachment").filter((a) => a.workOrderId === id);
const notes = () => table("notification");
const state = () => JSON.stringify(Object.fromEntries(Object.entries(db.tables).filter(([, rows]) => rows.length > 0)));

const REQUEST = { facility: "624", requestType: "machinery_equipment", equipmentId: "other", equipmentName: "Mixer 2", problem: "The belt slips under load.", priority: "medium", assigneeId: "eric" };
const STEP2 = { startDate: "2026-11-28", startTime: "08:00", stopTime: "09:30", repairedByKind: "internal", repairedByUserId: "eric", toolsAccounted: true, workDescription: "Replaced the belt.", completedDate: "2026-11-28", signatureName: "Eric Assignee" };
/** Opens a work order as `by` (default: Emma, a non-supervisor) for Eric. */
async function open(over: Json = {}, by = "emma") { as(by); const [status, body] = await call(CREATE(req("POST", { ...REQUEST, ...over }))); expect(status, JSON.stringify(body)).toBe(201); tick(); return body as { id: string; reference: string }; }
const start = async (id: string, who = "eric") => { as(who); const r = await call(START(req("POST", {}), ctx(id))); tick(); return r; };
const complete = async (id: string, who = "eric", body: Json = STEP2) => { as(who); const r = await call(COMPLETE(req("POST", { expectedUpdatedAt: stamp(id), ...body }), ctx(id))); tick(); return r; };
const assign = async (id: string, assigneeId: string, who: string) => { as(who); const r = await call(ASSIGN(req("POST", { assigneeId, expectedUpdatedAt: stamp(id) }), ctx(id))); tick(); return r; };
const cancel = async (id: string, who: string) => { as(who); const r = await call(CANCEL(req("POST", { reason: "No longer needed", expectedUpdatedAt: stamp(id) }), ctx(id))); tick(); return r; };

const FILE_OK = { kind: "problem", fileName: "photo.jpg", fileSize: 2_000_000, mimeType: "image/jpeg" };
const urlFor = (id: string, name: string) => `https://store123.private.blob.vercel-storage.com/work-orders/${id}/${name}`;
const token = (id: string, f: Json = {}, pathname?: string) => {
  const details = { ...FILE_OK, ...f };
  return call(TOKEN(req("POST", { type: "blob.generate-client-token", payload: { pathname: pathname ?? `work-orders/${id}/${details.kind}/${details.fileName}`, clientPayload: JSON.stringify(details), multipart: false } }), ctx(id)));
};
let n = 0;
/** Records an uploaded file and puts its content in the (mocked) private store. */
async function attach(id: string, f: Json = {}): Promise<[number, Json, string]> {
  const details = { ...FILE_OK, ...f };
  const fileUrl = f.fileUrl ?? urlFor(id, `${details.kind}/f-${++n}.jpg`);
  blob.stored.set(fileUrl, `CONTENT-OF-${details.fileName}`);
  const [status, body] = await call(ATTACH(req("POST", { ...details, fileUrl }), ctx(id)));
  return [status, body, fileUrl];
}

beforeEach(() => {
  vi.clearAllMocks();
  at("2026-11-28T18:00:00Z"); // Saturday November 28, 2026, 10:00 AM Pacific
  resetDb(); blob.stored.clear(); blob.tokens.length = 0; blob.deleted.length = 0; blob.failDelete = false; n = 0;
  seed("user", [...Object.entries(USERS).map(([id, u], i) => ({ id, ...u, active: true, createdAt: new Date(Date.UTC(2026, 0, 1 + i)) })), { id: "old", name: "Olga Former", role: "SUPERVISOR", active: false }]);
  seed("facility", [{ id: "fac-jb", name: "Julian Bakery" }, { id: "fac-624", name: "624" }]);
  as("carlos");
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════════════════════════
describe("attachments: who may do what", () => {
  it("every attachment route: 401 without a session, 403 for a deactivated account, and nothing is written", async () => {
    const { id } = await open();
    const [, made] = await attach(id);
    const routes: [string, () => Promise<Response>][] = [
      ["token", () => TOKEN(req("POST", { type: "blob.generate-client-token", payload: { pathname: `work-orders/${id}/problem/a.jpg`, clientPayload: JSON.stringify(FILE_OK), multipart: false } }), ctx(id))],
      ["record", () => ATTACH(req("POST", { ...FILE_OK, fileUrl: urlFor(id, "problem/x.jpg") }), ctx(id))],
      ["stream", () => FILE(req("GET"), fctx(id, made.id))], ["remove", () => REMOVE(req("DELETE"), fctx(id, made.id))],
      ["pdf", () => PDF(req("GET"), ctx(id))], ["csv", () => EXPORT(req("GET", undefined, "http://localhost/api/work-orders/export"))],
    ];
    const before = state();
    as(null);
    for (const [name, run] of routes) { const res = await run(); expect(res.status, name).toBe(401); expect(await res.json(), name).toEqual({ error: "Unauthorized" }); }
    as("old");
    for (const [name, run] of routes) expect((await run()).status, name).toBe(403);
    expect(state()).toBe(before);
    expect(blob.tokens).toHaveLength(0);
    expect(blob.deleted).toHaveLength(0);
  });

  it("an unrelated non-supervisor gets 404 on upload, stream, remove and the PDF: the work order's existence is not given away", async () => {
    const { id, reference } = await open();
    const [, made, url] = await attach(id);
    const before = state();
    as("eve");
    for (const [name, run] of [
      ["token", () => token(id)], ["record", () => call(ATTACH(req("POST", { ...FILE_OK, fileUrl: urlFor(id, "problem/e.jpg") }), ctx(id)))],
      ["remove", () => call(REMOVE(req("DELETE"), fctx(id, made.id)))], ["pdf", () => call(PDF(req("GET"), ctx(id)))],
    ] as [string, () => Promise<[number, Json]>][]) {
      const [status, body] = await run();
      expect([name, status, body]).toEqual([name, 404, { error: "Work order not found." }]);
    }
    const res = await FILE(req("GET"), fctx(id, made.id));
    expect(res.status).toBe(404);
    const text = await res.text();
    expect(text).not.toContain("CONTENT-OF");
    expect(text).not.toContain(reference);
    expect(state()).toBe(before);
    expect(blob.stored.has(url)).toBe(true);
    expect(blob.tokens).toHaveLength(0);
  });

  it("photos of the problem: the requester, the assignee and an admin may add them; a supervisor who is neither may only look", async () => {
    const { id } = await open();
    for (const who of ["emma", "eric", "carlos"]) { as(who); expect((await token(id))[0], who).toBe(200); expect((await attach(id))[0], who).toBe(201); }
    as("hugo");
    expect((await token(id))[0]).toBe(403);
    const [status, body] = await attach(id);
    expect([status, body.error]).toEqual([403, "Only the requester or the person it is assigned to can add photos of the problem."]);
    expect(files(id).map((f) => [f.kind, f.uploadedById, f.uploadedByName])).toEqual([["problem", "emma", "Emma Requester"], ["problem", "eric", "Eric Assignee"], ["problem", "carlos", "Carlos Gomory"]]);
    // … but the supervisor sees them and can open them
    const [, record] = await call(READ(req("GET"), ctx(id)));
    expect(record.attachments).toHaveLength(3);
    expect(record.can).toMatchObject({ addProblemFile: false, addRepairFile: false });
    expect((await FILE(req("GET"), fctx(id, record.attachments[0].id))).status).toBe(200);
  });

  it("photos of the repair: the assignee, during Step 2 (in progress); not before Start, and not the requester", async () => {
    const { id } = await open();
    as("eric");
    expect((await attach(id, { kind: "repair" }))[1].error).toBe("Photos of the repair are added by the person doing the work, once the work order is in progress.");
    await start(id);
    as("emma"); expect((await attach(id, { kind: "repair" }))[0]).toBe(403);
    as("hugo"); expect((await attach(id, { kind: "repair" }))[0]).toBe(403);
    as("eric"); expect((await token(id, { kind: "repair" }))[0]).toBe(200); expect((await attach(id, { kind: "repair" }))[0]).toBe(201);
    as("carlos"); expect((await attach(id, { kind: "repair" }))[0]).toBe(201); // an admin may
    expect(files(id).map((f) => [f.kind, f.uploadedById])).toEqual([["repair", "eric"], ["repair", "carlos"]]);
    as("eric"); expect((await call(READ(req("GET"), ctx(id))))[1].can).toMatchObject({ addProblemFile: true, addRepairFile: true });
    as("emma"); expect((await call(READ(req("GET"), ctx(id))))[1].can).toMatchObject({ addProblemFile: true, addRepairFile: false });
  });

  it("after Completed or Cancelled nothing more is added, except by an admin, and that is logged as such", async () => {
    const a = await open();
    await start(a.id); await complete(a.id);
    for (const who of ["emma", "eric"]) for (const kind of ["problem", "repair"]) {
      as(who);
      expect((await token(a.id, { kind }))[0], `${who} ${kind}`).toBe(403);
      const [status, body] = await attach(a.id, { kind });
      expect([status, body.error], `${who} ${kind}`).toEqual([403, "This work order is completed: no more files can be added to it."]);
    }
    expect(files(a.id)).toHaveLength(0);
    as("chris");
    expect((await attach(a.id, { kind: "repair", fileName: "invoice.pdf", mimeType: "application/pdf", description: "Supplier invoice" }))[0]).toBe(201);
    expect(events(a.id).at(-1)).toMatchObject({ action: "attachment_added", userName: "Chris Pence", changes: [{ field: "attachment", from: null, to: "invoice.pdf" }], note: "Photos of the repair: Supplier invoice (added after the work order was completed)" });
    const b = await open({ equipmentName: "Oven 1" });
    await cancel(b.id, "emma");
    as("emma"); expect((await attach(b.id))[1].error).toBe("This work order is cancelled / void: no more files can be added to it.");
    as("carlos"); expect((await attach(b.id))[0]).toBe(201);
    as("emma"); expect((await call(READ(req("GET"), ctx(b.id))))[1].can).toMatchObject({ addProblemFile: false, addRepairFile: false });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("attachments: what may be attached", () => {
  it("the token step runs the same checks and limits the token to that one type and 15 MB, in the work order's own folder", async () => {
    const { id } = await open();
    as("emma");
    expect(await token(id)).toEqual([200, { type: "blob.generate-client-token", clientToken: "short-lived-token" }]);
    expect(blob.tokens).toEqual([{ allowedContentTypes: ["image/jpeg"], maximumSizeInBytes: 15 * 1024 * 1024, addRandomSuffix: true }]);
    expect((await token(id, {}, "work-orders/another-order/problem/photo.jpg"))[1].error).toBe("The file is not being stored with its work order.");
    expect((await token(id, {}, "quality/incident/x/photo.jpg"))[0]).toBe(400);
    expect(blob.tokens).toHaveLength(1);
    expect(table("workOrderAttachment")).toHaveLength(0); // a token records nothing
  });
  it("types: JPEG, PNG, WebP, HEIC and PDF are accepted; anything else is refused at both steps", async () => {
    const { id } = await open();
    as("emma");
    for (const mimeType of ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"]) expect((await attach(id, { mimeType }))[0], mimeType).toBe(201);
    for (const mimeType of ["image/gif", "video/mp4", "text/html", "application/zip", "image/svg+xml", ""]) {
      expect((await token(id, { mimeType }))[1].error, mimeType).toBe("That file type is not allowed. Use JPEG, PNG, WebP, HEIC or PDF.");
      expect((await attach(id, { mimeType }))[0], mimeType).toBe(400);
    }
    expect(files(id)).toHaveLength(6);
  });
  it("size: up to 15 MB each; larger, empty or unsized files are refused", async () => {
    const { id } = await open();
    as("emma");
    expect((await attach(id, { fileSize: 15 * 1024 * 1024 }))[0]).toBe(201);
    for (const fileSize of [15 * 1024 * 1024 + 1, 200_000_000]) {
      expect((await token(id, { fileSize }))[1].error).toBe("The file is too large (15 MB at most).");
      expect((await attach(id, { fileSize }))[0]).toBe(400);
    }
    for (const fileSize of [0, -1, 1.5, "big", null]) expect((await attach(id, { fileSize }))[1].error, String(fileSize)).toBe("The file is empty.");
    expect((await attach(id, { fileName: "" }))[0]).toBe(400);
    expect((await attach(id, { kind: "evidence" }))[0]).toBe(400);
    expect((await attach(id, { description: "x".repeat(501) }))[0]).toBe(400);
    expect(files(id)).toHaveLength(1);
  });
  it("ten per kind per work order: the eleventh is refused at both steps, the other kind is counted separately, and removing one frees a place", async () => {
    const { id } = await open();
    await start(id);
    as("eric");
    for (let i = 0; i < 10; i++) expect((await attach(id))[0]).toBe(201);
    const full = "This work order already has 10 files of that kind, the most allowed. Remove one first.";
    expect((await token(id))[1].error).toBe(full);
    expect((await attach(id))[1].error).toBe(full);
    for (let i = 0; i < 10; i++) expect((await attach(id, { kind: "repair" }))[0], `repair ${i}`).toBe(201); // ten more of the other kind
    expect((await attach(id, { kind: "repair" }))[0]).toBe(400);
    expect(files(id)).toHaveLength(20);
    expect((await call(REMOVE(req("DELETE"), fctx(id, files(id)[0].id))))[0]).toBe(200);
    expect((await attach(id))[0]).toBe(201);
  });
  it("only a file uploaded into this work order's own folder in the private store can be recorded, and only once", async () => {
    const a = await open(); const b = await open({ equipmentName: "Oven 1" });
    as("emma");
    for (const fileUrl of [urlFor(b.id, "problem/x.jpg"), "https://evil.example.com/work-orders/" + a.id + "/problem/x.jpg", "http://store.private.blob.vercel-storage.com/work-orders/" + a.id + "/x.jpg", "https://store.private.blob.vercel-storage.com/quality/incident/x/y.jpg", "not a url", null]) {
      const [status, body] = await call(ATTACH(req("POST", { ...FILE_OK, fileUrl }), ctx(a.id)));
      expect([status, body.error], String(fileUrl)).toEqual([400, "That file was not uploaded for this work order."]);
    }
    const [s1, , url] = await attach(a.id);
    expect(s1).toBe(201);
    expect((await attach(a.id, { fileUrl: url }))[0]).toBe(409); // the same stored file, recorded again
    expect(files(a.id)).toHaveLength(1);
    expect(files(a.id)[0]).toMatchObject({ pathname: `work-orders/${a.id}/problem/f-1.jpg`, fileUrl: url, fileSize: 2_000_000, mimeType: "image/jpeg" });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("attachments: reading and removing", () => {
  it("the file is streamed through the app to those who may see the work order; its storage address never reaches the browser", async () => {
    const { id } = await open();
    as("emma");
    const [, made, url] = await attach(id, { fileName: "belt photo.jpg", description: "Front view" });
    for (const who of ["emma", "eric", "hugo", "carlos"]) {
      as(who);
      const res = await FILE(req("GET"), fctx(id, made.id));
      expect(res.status, who).toBe(200);
      expect(await res.text()).toBe("CONTENT-OF-belt photo.jpg");
      expect(res.headers.get("Content-Type")).toBe("image/jpeg");
      expect(res.headers.get("Content-Disposition")).toBe('inline; filename="belt photo.jpg"');
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
    const download = await FILE(req("GET", undefined, `http://localhost/api/work-orders/${id}/attachments/${made.id}?download=1`), fctx(id, made.id));
    expect(download.headers.get("Content-Disposition")).toBe('attachment; filename="belt photo.jpg"');
    const [, record] = await call(READ(req("GET"), ctx(id)));
    expect(record.attachments).toEqual([{ id: made.id, kind: "problem", fileName: "belt photo.jpg", fileSize: 2_000_000, mimeType: "image/jpeg", description: "Front view", uploadedAt: expect.any(String), uploadedByName: "Emma Requester", canRemove: true }]);
    expect(JSON.stringify(record)).not.toContain("blob.vercel-storage");
    expect(JSON.stringify(record)).not.toContain(url);
  });
  it("a file is only reachable under its own work order: another order's id, or an unknown file, is 404", async () => {
    const a = await open(); const b = await open({ equipmentName: "Oven 1", assigneeId: "eve" }, "eve");
    as("emma");
    const [, made] = await attach(a.id);
    as("eve"); // Eve can see b, not a: asking for a's file through b does not work
    expect((await FILE(req("GET"), fctx(b.id, made.id))).status).toBe(404);
    expect((await call(REMOVE(req("DELETE"), fctx(b.id, made.id))))[0]).toBe(404);
    as("carlos");
    expect((await FILE(req("GET"), fctx(a.id, "no-such-file"))).status).toBe(404);
    expect((await FILE(req("GET"), fctx(b.id, made.id))).status).toBe(404);
    expect(files(a.id)).toHaveLength(1);
  });
  it("adding is written in the change log", async () => {
    const { id } = await open();
    as("eric");
    await attach(id, { fileName: "leak.png", mimeType: "image/png", description: "Under the gearbox" });
    expect(events(id).at(-1)).toMatchObject({ action: "attachment_added", userName: "Eric Assignee", changes: [{ field: "attachment", from: null, to: "leak.png" }], note: "Photos of the problem: Under the gearbox" });
  });
  it("removal: by the person who added it or an admin; the row goes, the change log records it, and the stored file is deleted", async () => {
    const { id } = await open();
    as("emma");
    const [, mine, url] = await attach(id, { fileName: "wrong.jpg" });
    as("eric"); expect((await call(REMOVE(req("DELETE"), fctx(id, mine.id))))).toEqual([403, { error: "Only the person who added this file, or an admin, can remove it." }]);
    as("hugo"); expect((await call(REMOVE(req("DELETE"), fctx(id, mine.id))))[0]).toBe(403);
    expect(files(id)).toHaveLength(1);
    expect(blob.deleted).toEqual([]);
    as("emma");
    expect(await call(REMOVE(req("DELETE"), fctx(id, mine.id)))).toEqual([200, { removed: "wrong.jpg", fileDeleted: true }]);
    expect(files(id)).toHaveLength(0);
    expect(blob.deleted).toEqual([url]);
    expect(blob.stored.has(url)).toBe(false);
    expect(events(id).at(-1)).toMatchObject({ action: "attachment_removed", userName: "Emma Requester", changes: [{ field: "attachment", from: "wrong.jpg", to: null }], note: "Photos of the problem" });
    expect((await call(REMOVE(req("DELETE"), fctx(id, mine.id))))[0]).toBe(404); // already gone
    // an admin removes someone else's file
    as("eric"); const [, theirs, url2] = await attach(id);
    as("carlos"); expect((await call(REMOVE(req("DELETE"), fctx(id, theirs.id))))[0]).toBe(200);
    expect(blob.deleted).toEqual([url, url2]);
    // the record tells each person which files they may remove
    as("eric"); await attach(id);
    as("eric"); expect((await call(READ(req("GET"), ctx(id))))[1].attachments[0].canRemove).toBe(true);
    as("emma"); expect((await call(READ(req("GET"), ctx(id))))[1].attachments[0].canRemove).toBe(false);
    as("carlos"); expect((await call(READ(req("GET"), ctx(id))))[1].attachments[0].canRemove).toBe(true);
  });
  it("once the work order is Completed or Cancelled only an admin can remove a file", async () => {
    const { id } = await open();
    await start(id);
    as("eric"); const [, made] = await attach(id, { kind: "repair" });
    await complete(id);
    as("eric");
    expect(await call(REMOVE(req("DELETE"), fctx(id, made.id)))).toEqual([403, { error: "This work order is completed: only an admin can remove its files." }]);
    expect((await call(READ(req("GET"), ctx(id))))[1].attachments[0].canRemove).toBe(false);
    as("carlos"); expect((await call(REMOVE(req("DELETE"), fctx(id, made.id))))[0]).toBe(200);
  });
  it("if the store cannot be reached the removal still stands, and says the file was not deleted", async () => {
    const { id } = await open();
    as("emma"); const [, made, url] = await attach(id);
    blob.failDelete = true;
    expect(await call(REMOVE(req("DELETE"), fctx(id, made.id)))).toEqual([200, { removed: "photo.jpg", fileDeleted: false }]);
    expect(files(id)).toHaveLength(0);
    expect(blob.stored.has(url)).toBe(true);
    expect(events(id).at(-1)!.action).toBe("attachment_removed");
  });
  it("copied, not shared: nothing in the Quality attachment code, tables or folder is used", async () => {
    const { id } = await open();
    as("emma"); await attach(id);
    expect(table("qualityAttachment")).toHaveLength(0);
    expect(table("qualityEvent")).toHaveLength(0);
    const read = (p: string) => readFileSync(resolve(__dirname, "../../../..", p), "utf8");
    for (const f of ["lib/work-orders-server.ts", "components/work-orders/WorkOrderAttachments.tsx", "app/api/work-orders/[id]/attachments/route.ts", "app/api/work-orders/[id]/attachments/[attachmentId]/route.ts", "app/api/work-orders/[id]/attachments/upload-token/route.ts"]) {
      expect(read(f), f).not.toMatch(/quality-attachments|QualityAttachments|qualityAttachment|quality-server|requireQuality|\/api\/quality/);
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the PDF route", () => {
  it("same visibility as the record; the layout carries both steps, the signature, the files and the change log", async () => {
    const { id, reference } = await open({ priority: "high" });
    as("emma"); await attach(id, { fileName: "before.jpg", description: "Belt worn" });
    await start(id);
    as("eric"); await attach(id, { kind: "repair", fileName: "after.pdf", mimeType: "application/pdf", fileSize: 5000 });
    at("2026-11-29T07:30:00Z"); // 11:30 PM Pacific on the 28th
    await complete(id, "eric", { ...STEP2, startTime: "14:05" , stopTime: "16:30" });
    for (const who of ["emma", "eric", "hugo", "carlos"]) { as(who); expect((await call(PDF(req("GET"), ctx(id))))[0], who).toBe(200); }
    as("hugo");
    const before = state();
    const [, body] = await call(PDF(req("GET"), ctx(id)));
    expect(state()).toBe(before); // making the layout writes nothing
    expect(body.filename).toBe(`${reference}.pdf`);
    const flat = (body.html as string).replace(/<\/div><div class="l">/g, " ");
    for (const piece of [
      reference, "Maintenance Work Order", "COMPLETED", ">Step 1 — Request<", ">Step 2 — Action<", "Status: Completed", "Due: 11/28/2026",
      '<td class="k">Start time</td><td class="v">2:05 PM</td>', '<td class="k">Stop time</td><td class="v">4:30 PM</td>', '<td class="k">Repaired by</td><td class="v">Internal: Eric Assignee</td>',
      '<td class="k">Complete name (signature)</td><td class="v">Eric Assignee</td>', '<td class="k">Signed in as</td><td class="v">Eric Assignee</td>', '<td class="k">Signed on (Pacific)</td><td class="v">11/28/2026, 11:30 PM PT</td>',
      ">Attachments (2)<", "before.jpg Belt worn", "Photos of the problem", "after.pdf", "PDF · 5 KB", ">Change log (5)<", "Status: In progress → Completed",
      "by Hugo Ayala", "Page 1 of",
    ]) expect(flat, piece).toContain(piece);
    expect(flat).not.toContain("blob.vercel-storage");
    expect(flat).not.toContain("data-void-banner");
    expect((await call(PDF(req("GET"), ctx("nope"))))[0]).toBe(404);
  });
  it("a cancelled work order carries the CANCELLED / VOID banner with who, when and the reason", async () => {
    const { id } = await open();
    await cancel(id, "emma");
    as("carlos");
    const html = (await call(PDF(req("GET"), ctx(id))))[1].html as string;
    expect(html).toContain("data-void-banner>CANCELLED / VOID — on 11/28/2026, 10:01 AM PT by Emma Requester. It is kept for the record.</div>");
    expect(html).toContain("Reason: No longer needed");
    expect(html).toContain("CANCELLED / VOID &nbsp;|&nbsp;");
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the CSV export", () => {
  async function exported(href: string) {
    const res = await EXPORT(new NextRequest(`http://localhost${href}`));
    const bytes = new Uint8Array(await res.clone().arrayBuffer());
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    return { res, bytes, text, lines: parseCsv(text.slice(1)) };
  }
  function parseCsv(text: string): string[][] {
    const rows: string[][] = [[]];
    let cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
      else if (ch === '"') quoted = true;
      else if (ch === ",") { rows[rows.length - 1].push(cell); cell = ""; }
      else if (ch === "\r" && text[i + 1] === "\n") { rows[rows.length - 1].push(cell); cell = ""; rows.push([]); i++; }
      else cell += ch;
    }
    if (rows[rows.length - 1].length === 0 && cell === "") rows.pop();
    return rows;
  }
  const column = (lines: string[][], name: string) => { const i = lines[0].indexOf(name); return lines.slice(1).map((l) => l[i]); };
  /** A varied set: different people, facilities, priorities, types and statuses. */
  async function world() {
    const a = await open({ priority: "high" }, "emma"); // Emma → Eric, 624
    const b = await open({ facility: "Julian Bakery", equipmentName: "=SUM(A1:A9)", problem: '+1 "quoted", with a comma\nand a second line', requestType: "facility", assigneeId: "hugo" }, "carlos");
    const c = await open({ equipmentName: "-Oven 1", problem: "@home it works", priority: "low", assigneeId: "emma" }, "eric");
    const d = await open({ equipmentName: "Dock door", assigneeId: "ivan" }, "hugo");
    await start(a.id); as("eric"); await attach(a.id); await attach(a.id, { kind: "repair" }); await complete(a.id);
    await start(b.id, "hugo");
    await cancel(d.id, "hugo");
    return { a, b, c, d };
  }

  it("an admin gets a CSV file: UTF-8 with a BOM, named with the Pacific date, never cached", async () => {
    at("2026-11-29T07:30:00Z"); // 11:30 PM on November 28 in Pacific time
    as("carlos");
    const { res, bytes, text } = await exported("/api/work-orders/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="work-orders-2026-11-28.csv"');
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(text.startsWith(CSV_BOM)).toBe(true);
    expect(parseCsv(text.slice(1))).toHaveLength(1); // an empty list is the heading row alone
    expect(text.endsWith("\r\n")).toBe(true);
  });

  it("the filters are applied on the server and give exactly what the list shows that person", async () => {
    await world();
    const cases: WorkOrderFilters[] = [
      {}, { showCancelled: true }, { status: "open" }, { status: "in_progress" }, { status: "completed" }, { status: "cancelled" }, { priority: "high" }, { priority: "low" },
      { requestType: "facility" }, { facility: "624" }, { facility: "Julian Bakery" }, { assignedToMe: true }, { requestedByMe: true }, { assignedToMe: true, showCancelled: true },
      { status: "open", priority: "medium" }, { facility: "624", status: "completed" }, { priority: "high", status: "cancelled" },
    ];
    for (const who of ["carlos", "hugo", "emma", "eric", "eve"]) {
      as(who);
      const list = (await (await LIST()).json()).workOrders as WorkOrderRow[];
      for (const f of cases) {
        const { lines } = await exported(workOrderExportHref(f));
        expect(column(lines, "Reference"), `${who} ${JSON.stringify(f)}`).toEqual(filterWorkOrders(list, f, who).map((r) => r.reference));
      }
    }
    as("carlos");
    expect(column((await exported("/api/work-orders/export")).lines, "Reference")).toEqual(["WO-2026-003", "WO-2026-002", "WO-2026-001"]);
    expect(column((await exported("/api/work-orders/export?showCancelled=1")).lines, "Reference")).toEqual(["WO-2026-004", "WO-2026-003", "WO-2026-002", "WO-2026-001"]);
  });

  it("visibility is enforced on the server: a non-supervisor exports only what they requested or are assigned, whatever the address says", async () => {
    const w = await world();
    as("emma");
    expect(column((await exported("/api/work-orders/export?showCancelled=1")).lines, "Reference")).toEqual(["WO-2026-003", "WO-2026-001"]);
    as("eve");
    for (const href of ["/api/work-orders/export?showCancelled=1", `/api/work-orders/export?ids=${w.a.id},${w.b.id}&id=${w.a.id}&all=1&viewer=carlos&role=ADMIN`, "/api/work-orders/export?status=completed"]) {
      const { text, lines } = await exported(href);
      expect(lines, href).toHaveLength(1);
      expect(text).not.toContain("WO-2026");
    }
    as("ivan"); // a supervisor sees everything, including the one assigned to him
    expect(column((await exported("/api/work-orders/export?assignedToMe=1&showCancelled=1")).lines, "Reference")).toEqual(["WO-2026-004"]);
    as("hugo");
    expect(column((await exported(`/api/work-orders/export?ids=${w.a.id}&status=in_progress`)).lines, "Reference")).toEqual(["WO-2026-002"]); // a list of ids means nothing
  });

  it("one flat row per work order: Pacific dates, 12-hour times, Yes / No, and no cell a spreadsheet would run", async () => {
    await world();
    as("carlos");
    const before = state();
    const { lines, text } = await exported("/api/work-orders/export?showCancelled=1");
    expect(state()).toBe(before); // exporting writes nothing
    expect(lines[0]).toEqual([
      "Reference", "Facility", "Request type", "Equipment or area", "Problem", "Priority", "Status", "Due date", "Overdue", "Requested by", "Requested date", "Requested time (PT)", "Assigned to",
      "Started", "Start date", "Start time", "Stop time", "Repaired by", "Tools accounted for and area cleaned", "Description of work", "Date work completed", "Signature", "Signed date",
      "Cancelled date", "Cancel reason", "Photos of the problem", "Photos of the repair",
    ]);
    const byRef = Object.fromEntries(lines.slice(1).map((l) => [l[0], Object.fromEntries(lines[0].map((h, i) => [h, l[i]]))]));
    expect(byRef["WO-2026-001"]).toEqual({
      Reference: "WO-2026-001", Facility: "624", "Request type": "Machinery / Equipment", "Equipment or area": "Mixer 2", Problem: "The belt slips under load.", Priority: "High", Status: "Completed",
      "Due date": "11/28/2026", Overdue: "No", "Requested by": "Emma Requester", "Requested date": "11/28/2026", "Requested time (PT)": "10:00 AM", "Assigned to": "Eric Assignee", Started: "11/28/2026",
      "Start date": "11/28/2026", "Start time": "8:00 AM", "Stop time": "9:30 AM", "Repaired by": "Internal: Eric Assignee", "Tools accounted for and area cleaned": "Yes", "Description of work": "Replaced the belt.",
      "Date work completed": "11/28/2026", Signature: "Eric Assignee", "Signed date": "11/28/2026", "Cancelled date": "", "Cancel reason": "", "Photos of the problem": "1", "Photos of the repair": "1",
    });
    // formula injection: a cell that starts with =, +, - or @ gets a leading apostrophe
    expect(byRef["WO-2026-002"]["Equipment or area"]).toBe("'=SUM(A1:A9)");
    expect(byRef["WO-2026-002"].Problem).toBe('\'+1 "quoted", with a comma\nand a second line');
    expect(byRef["WO-2026-003"]["Equipment or area"]).toBe("'-Oven 1");
    expect(byRef["WO-2026-003"].Problem).toBe("'@home it works");
    expect(text).not.toMatch(/(^|,|\n)[=+\-@]/); // no cell in the whole file starts with one of them
    expect(text).toContain('"\'+1 ""quoted"", with a comma\nand a second line"');
    expect(byRef["WO-2026-002"]).toMatchObject({ Status: "In progress", Facility: "Julian Bakery", "Request type": "Facility", "Tools accounted for and area cleaned": "", "Start time": "", "Due date": "12/05/2026" });
    expect(byRef["WO-2026-003"]).toMatchObject({ Status: "Open", Priority: "Low", "Due date": "12/28/2026", Overdue: "No" });
    expect(byRef["WO-2026-004"]).toMatchObject({ Status: "Cancelled / Void", "Cancelled date": "11/28/2026", "Cancel reason": "No longer needed" });
    // overdue is worked out for today in Pacific time
    at("2026-12-10T18:00:00Z");
    const later = await exported("/api/work-orders/export?showCancelled=1");
    expect(Object.fromEntries(later.lines.slice(1).map((l) => [l[0], l[later.lines[0].indexOf("Overdue")]]))).toEqual({ "WO-2026-001": "No", "WO-2026-002": "Yes", "WO-2026-003": "No", "WO-2026-004": "No" });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("notifications", () => {
  const sent = () => notes().map((x) => [x.type, x.userId, x.title]);
  it("the assignee is told when a work order is assigned to them, with a link to it", async () => {
    const { id, reference } = await open({ priority: "high" });
    expect(notes()).toHaveLength(1);
    const created = events(id).find((e) => e.action === "created")!;
    expect(notes()[0]).toMatchObject({
      userId: "eric", type: "WORK_ORDER_ASSIGNED", title: `${reference} assigned to you`, body: "Mixer 2 — The belt slips under load. Due 11/28/2026. Requested by Emma Requester.",
      dedupeKey: `WORK_ORDER_ASSIGNED:${id}:${created.id}`, instanceId: wo(id).taskInstanceId,
    });
    expect(notes()[0].readAt ?? null).toBeNull(); // unread
    expect(notificationHref(notes()[0] as never)).toBe(`/dashboard/work-orders/${id}`);
    // it reaches the assignee's bell, and nobody else's
    as("eric"); expect(((await (await NOTIFICATIONS()).json()) as Json[]).map((x) => [x.type, x.title, notificationHref(x as never)])).toEqual([["WORK_ORDER_ASSIGNED", `${reference} assigned to you`, `/dashboard/work-orders/${id}`]]);
    for (const who of ["emma", "hugo", "carlos"]) { as(who); expect(await (await NOTIFICATIONS()).json(), who).toEqual([]); }
  });
  it("nobody is notified of their own action: requester = assignee, reassigning to yourself, completing your own request", async () => {
    const a = await open({ assigneeId: "emma" }, "emma"); // Emma asks herself
    expect(notes()).toHaveLength(0);
    await start(a.id, "emma");
    await complete(a.id, "emma", { ...STEP2, repairedByUserId: "emma", signatureName: "Emma Requester" }); // and completes her own request
    expect(notes()).toHaveLength(0);
    const b = await open({ equipmentName: "Oven 1" }, "emma"); // Emma → Eric: Eric is told
    expect(sent()).toEqual([["WORK_ORDER_ASSIGNED", "eric", "WO-2026-002 assigned to you"]]);
    await assign(b.id, "emma", "emma"); // Emma takes it back herself: nobody is told
    expect(notes()).toHaveLength(1);
    await assign(b.id, "carlos", "carlos"); // an admin takes it: nobody is told
    expect(notes()).toHaveLength(1);
    await start(b.id, "carlos");
    await complete(b.id, "carlos", { ...STEP2, signatureName: "Carlos Gomory" }); // Carlos completes Emma's request: Emma is told
    expect(sent()).toEqual([["WORK_ORDER_ASSIGNED", "eric", "WO-2026-002 assigned to you"], ["WORK_ORDER_COMPLETED", "emma", "WO-2026-002 completed"]]);
  });
  it("reassigning tells the new person; reassigning to the same person again later tells them again", async () => {
    const { id, reference } = await open();
    await assign(id, "hugo", "emma");
    await assign(id, "ivan", "hugo");
    await assign(id, "hugo", "carlos"); // back to Hugo, a second time
    expect(sent()).toEqual([
      ["WORK_ORDER_ASSIGNED", "eric", `${reference} assigned to you`], ["WORK_ORDER_ASSIGNED", "hugo", `${reference} reassigned to you`],
      ["WORK_ORDER_ASSIGNED", "ivan", `${reference} reassigned to you`], ["WORK_ORDER_ASSIGNED", "hugo", `${reference} reassigned to you`],
    ]);
    const keys = notes().map((x) => x.dedupeKey);
    expect(new Set(keys).size).toBe(4);
    const reassigned = events(id).filter((e) => e.action === "reassigned").map((e) => e.id);
    expect(keys.slice(1)).toEqual(reassigned.map((e) => `WORK_ORDER_ASSIGNED:${id}:${e}`));
    expect(notes()[3].body).toBe("Mixer 2 — The belt slips under load. Due 12/05/2026. Reassigned by Carlos Gomory.");
    // a refused reassignment (same person, inactive user, stale copy) tells nobody
    as("carlos");
    await call(ASSIGN(req("POST", { assigneeId: "hugo", expectedUpdatedAt: stamp(id) }), ctx(id)));
    await call(ASSIGN(req("POST", { assigneeId: "old", expectedUpdatedAt: stamp(id) }), ctx(id)));
    await call(ASSIGN(req("POST", { assigneeId: "ivan", expectedUpdatedAt: "2020-01-01T00:00:00.000Z" }), ctx(id)));
    expect(notes()).toHaveLength(4);
  });
  it("a retry of the same event never duplicates: the key is the kind of event, the work order and its change-log entry", async () => {
    const { id } = await open();
    const first = notes()[0];
    for (let i = 0; i < 3; i++) await notifyUser({ userId: "eric", type: "WORK_ORDER_ASSIGNED", title: "again", body: "again", dedupeKey: first.dedupeKey });
    expect(notes()).toHaveLength(1);
    expect(notes()[0].title).toBe(first.title); // the first one stands, unchanged
    expect(woNotificationKey("WORK_ORDER_ASSIGNED", id, "ev-1")).toBe(`WORK_ORDER_ASSIGNED:${id}:ev-1`);
    expect(woNotificationKey("WORK_ORDER_ASSIGNED", id, "ev-1")).not.toBe(woNotificationKey("WORK_ORDER_COMPLETED", id, "ev-1"));
  });
  it("the requester is told when it is completed, once; a refused or repeated submit tells nobody", async () => {
    const { id, reference } = await open();
    await start(id);
    await complete(id, "eric", { ...STEP2, toolsAccounted: false }); // refused: tools No
    expect(sent()).toEqual([["WORK_ORDER_ASSIGNED", "eric", `${reference} assigned to you`]]);
    await complete(id);
    await complete(id); // a second submit is refused
    const done = notes().filter((x) => x.type === "WORK_ORDER_COMPLETED");
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ userId: "emma", title: `${reference} completed`, body: "Mixer 2 — completed by Eric Assignee.", dedupeKey: `WORK_ORDER_COMPLETED:${id}:${events(id).find((e) => e.action === "completed")!.id}` });
    expect(notificationHref(done[0] as never)).toBe(`/dashboard/work-orders/${id}`);
  });
  it("only the three approved kinds are written by work orders; starting, saving a draft and files notify nobody", async () => {
    const a = await open();
    await start(a.id);
    as("eric"); await call(SAVE(req("PATCH", { expectedUpdatedAt: stamp(a.id), workDescription: "Half done" }), ctx(a.id)));
    as("eric"); await attach(a.id, { kind: "repair" });
    expect(sent()).toEqual([["WORK_ORDER_ASSIGNED", "eric", "WO-2026-001 assigned to you"]]);
    await complete(a.id);
    const b = await open({ equipmentName: "Oven 1" });
    await cancel(b.id, "emma");
    expect(Array.from(new Set(notes().map((x) => x.type))).sort()).toEqual(["WORK_ORDER_ASSIGNED", "WORK_ORDER_CANCELLED", "WORK_ORDER_COMPLETED"]);
  });

  it("cancelling an order nobody started: the task is deleted and its 'assigned' notification goes with it, but the 'cancelled' notification stays and still opens the work order", async () => {
    const { id, reference } = await open({ priority: "high" });
    const taskId = wo(id).taskInstanceId as string;
    await sendReminders(); // the task also has an ordinary reminder
    expect(notes().map((x) => [x.type, x.instanceId]).sort()).toEqual([["TASK_DUE_TODAY", taskId], ["WORK_ORDER_ASSIGNED", taskId]]);
    seed("notification", [{ id: "other", userId: "ivan", instanceId: "another-task", type: "TASK_DUE_SOON", title: "t", body: "b", dedupeKey: "other-key" }]);
    as("emma");
    expect((await call(CANCEL(req("POST", { reason: "Fixed itself after a restart", expectedUpdatedAt: stamp(id) }), ctx(id))))[0]).toBe(200);
    // the untouched task is gone, with its audit row and the notifications that were about that task
    expect(table("ruleInstance").find((t) => t.id === taskId)).toBeUndefined();
    expect(wo(id).taskInstanceId).toBeNull();
    expect(notes().some((x) => x.type === "WORK_ORDER_ASSIGNED" || x.type === "TASK_DUE_TODAY")).toBe(false);
    expect(notes().find((x) => x.id === "other")).toBeTruthy(); // somebody else's notification is untouched
    // the cancel notification is there, for the assignee, and is not tied to the deleted task
    const cancelled = notes().filter((x) => x.type === "WORK_ORDER_CANCELLED");
    expect(cancelled).toHaveLength(1);
    const event = events(id).find((e) => e.action === "cancelled")!;
    expect(cancelled[0]).toMatchObject({ userId: "eric", title: `${reference} cancelled`, body: "Mixer 2 — cancelled by Emma Requester. Reason: Fixed itself after a restart", dedupeKey: `WORK_ORDER_CANCELLED:${id}:${event.id}` });
    expect(cancelled[0].instanceId ?? null).toBeNull();
    expect(notificationHref(cancelled[0] as never)).toBe(`/dashboard/work-orders/${id}`);
    // it reaches the assignee's bell, and the work order it opens is still readable by them
    as("eric");
    expect(((await (await NOTIFICATIONS()).json()) as Json[]).map((x) => [x.type, notificationHref(x as never)])).toEqual([["WORK_ORDER_CANCELLED", `/dashboard/work-orders/${id}`]]);
    expect((await call(READ(req("GET"), ctx(id))))[1].record).toMatchObject({ status: "cancelled", cancelReason: "Fixed itself after a restart" });
    // nothing later removes it: loading the list and the record (the self-heal), and the reminders, leave it there
    await LIST(); await sendReminders();
    expect(notes().filter((x) => x.type === "WORK_ORDER_CANCELLED")).toHaveLength(1);
  });

  it("cancelling an order whose task has history: the task is kept as Skipped, and the cancel notification is there", async () => {
    const { id, reference } = await open({ priority: "high" });
    await start(id);
    const taskId = wo(id).taskInstanceId as string;
    as("carlos"); // an admin cancels it
    expect((await call(CANCEL(req("POST", { reason: "The machine is being replaced", expectedUpdatedAt: stamp(id) }), ctx(id))))[0]).toBe(200);
    expect(table("ruleInstance").find((t) => t.id === taskId)).toMatchObject({ status: "SKIPPED", skipReason: "Work order cancelled: The machine is being replaced" });
    expect(wo(id).taskInstanceId).toBe(taskId);
    expect(sent()).toEqual([["WORK_ORDER_ASSIGNED", "eric", `${reference} assigned to you`], ["WORK_ORDER_CANCELLED", "eric", `${reference} cancelled`]]);
    const cancelled = notes().find((x) => x.type === "WORK_ORDER_CANCELLED")!;
    expect(cancelled.body).toBe("Mixer 2 — cancelled by Carlos Gomory. Reason: The machine is being replaced");
    expect(notificationHref(cancelled as never)).toBe(`/dashboard/work-orders/${id}`);
  });

  it("cancel never notifies yourself, tells nobody when it is refused, and a retry never duplicates", async () => {
    // the assignee is also the requester, and cancels their own order
    const own = await open({ assigneeId: "emma" }, "emma");
    await cancel(own.id, "emma");
    expect(notes()).toHaveLength(0);
    // an admin who is the assignee cancels someone else's request
    const mine = await open({ assigneeId: "carlos", equipmentName: "Oven 1" }, "emma");
    await cancel(mine.id, "carlos");
    expect(notes().filter((x) => x.type === "WORK_ORDER_CANCELLED")).toHaveLength(0);
    // refused cancels: the assignee may not cancel, no reason given, already cancelled
    const c = await open({ equipmentName: "Dock door" });
    as("eric"); expect((await call(CANCEL(req("POST", { reason: "not mine to cancel", expectedUpdatedAt: stamp(c.id) }), ctx(c.id))))[0]).toBe(403);
    as("emma"); expect((await call(CANCEL(req("POST", { reason: "", expectedUpdatedAt: stamp(c.id) }), ctx(c.id))))[0]).toBe(422);
    expect(notes().filter((x) => x.type === "WORK_ORDER_CANCELLED")).toHaveLength(0);
    await cancel(c.id, "emma");
    await cancel(c.id, "emma"); // already cancelled: refused
    const cancelled = notes().filter((x) => x.type === "WORK_ORDER_CANCELLED");
    expect(cancelled.map((x) => x.userId)).toEqual(["eric"]);
    for (let i = 0; i < 3; i++) await notifyUser({ userId: "eric", type: "WORK_ORDER_CANCELLED", title: "again", body: "again", dedupeKey: cancelled[0].dedupeKey });
    expect(notes().filter((x) => x.type === "WORK_ORDER_CANCELLED")).toHaveLength(1);
  });

  it("voiding a completed work order also tells the assignee", async () => {
    const { id, reference } = await open();
    await start(id); await complete(id);
    await cancel(id, "carlos");
    expect(sent().at(-1)).toEqual(["WORK_ORDER_CANCELLED", "eric", `${reference} cancelled`]);
    expect(table("ruleInstance").find((t) => t.id === wo(id).taskInstanceId)!.status).toBe("DONE"); // the finished task is left as it is
  });
  it("the existing task reminders still work next to them, with their own kinds and keys", async () => {
    const { id } = await open({ priority: "high" }); // due today
    await sendReminders();
    expect(notes().map((x) => [x.type, x.userId]).sort()).toEqual([["TASK_DUE_TODAY", "eric"], ["WORK_ORDER_ASSIGNED", "eric"]]);
    const reminder = notes().find((x) => x.type === "TASK_DUE_TODAY")!;
    expect(reminder.dedupeKey).toBe(`TASK_DUE_TODAY:${wo(id).taskInstanceId}:2026-11-28`);
    expect(notificationHref(reminder as never)).toBeNull(); // task reminders go to the dashboard, as before
  });
  it("a failure to notify never fails the work order", async () => {
    db.failOn = (model) => model === "notification"; // the notifications table refuses every write
    as("emma");
    const [status, body] = await call(CREATE(req("POST", REQUEST)));
    db.failOn = null;
    expect(status).toBe(201);
    expect(wo(body.id).status).toBe("open");
    expect(notes()).toHaveLength(0);
  });
});
