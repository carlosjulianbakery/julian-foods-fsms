/**
 * Shipping Form, phase 2: photos and PDFs on a shipment, the PDF of a record and the CSV export.
 * Real routes and server functions over the in-memory database; Blob storage is mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { NextRequest } from "next/server";

const blob = vi.hoisted(() => ({ stored: new Map<string, string>(), tokens: [] as unknown[], deleted: [] as string[], attempted: [] as string[], failDelete: null as null | ((url: string) => boolean) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../quality/__tests__/memdb"); return { prisma: makePrisma() }; });
// Vercel Blob is mocked: a private store that only `get` can read, a token step that runs the route's own check, and `del`
vi.mock("@vercel/blob", () => ({
  get: vi.fn(async (url: string, opts: { access: string }) => (opts.access === "private" && blob.stored.has(url) ? { stream: new Response(blob.stored.get(url)!).body, blob: { contentType: "application/octet-stream" } } : null)),
  del: vi.fn(async (url: string) => { blob.attempted.push(url); if (blob.failDelete?.(url)) throw new Error("store unreachable"); blob.deleted.push(url); blob.stored.delete(url); }),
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
import { GET as LIST, POST as CREATE } from "@/app/api/shipping/route";
import { GET as READ, PATCH as SAVE, DELETE as DISCARD } from "@/app/api/shipping/[id]/route";
import { POST as SUBMIT } from "@/app/api/shipping/[id]/submit/route";
import { POST as CORRECT } from "@/app/api/shipping/[id]/correct/route";
import { POST as VOID } from "@/app/api/shipping/[id]/void/route";
import { POST as TOKEN } from "@/app/api/shipping/[id]/attachments/upload-token/route";
import { POST as ATTACH } from "@/app/api/shipping/[id]/attachments/route";
import { GET as FILE, DELETE as REMOVE } from "@/app/api/shipping/[id]/attachments/[attachmentId]/route";
import { GET as PDF } from "@/app/api/shipping/[id]/pdf/route";
import { GET as EXPORT } from "@/app/api/shipping/export/route";
import { CSV_BOM } from "@/lib/quality-export";
import { CHECK_FIELDS, DOCUMENT_CHECKS, VEHICLE_CHECKS } from "@/lib/shipping";
import { SHIP_COLUMNS } from "@/lib/shipping-export";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const USERS: Json = {
  carlos: { name: "Carlos Gomory", role: "ADMIN" }, chris: { name: "Chris Pence", role: "ADMIN" }, hugo: { name: "Hugo Ayala", role: "SUPERVISOR" }, ivan: { name: "Ivan Diaz", role: "SUPERVISOR" },
  emma: { name: "Emma Employee", role: "EMPLOYEE" },
};
const as = (id: string | null) => session.mockResolvedValue(id ? { user: { id, role: USERS[id]?.role ?? "SUPERVISOR", name: USERS[id]?.name ?? id, email: `${id}@example.com` } } : null);
const URL0 = "http://localhost/api/shipping";
const req = (method: string, body?: unknown, url = URL0) => new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const call = async (r: Promise<Response>): Promise<[number, Json]> => { const res = await r; return [res.status, await res.json()]; };
const ctx = (id: string) => ({ params: { id } });
const fctx = (id: string, attachmentId: string) => ({ params: { id, attachmentId } });
const rec = (id: string) => table("shippingRecord").find((r) => r.id === id)!;
const stamp = (id: string) => rec(id).updatedAt.toISOString();
const events = (id: string) => table("shippingEvent").filter((e) => e.recordId === id);
const files = (id: string) => table("shippingAttachment").filter((a) => a.recordId === id);
const state = () => JSON.stringify(Object.fromEntries(Object.entries(db.tables).filter(([, rows]) => rows.length > 0)));

const TICKED = Object.fromEntries(CHECK_FIELDS.map((f) => [f, true]));
const FULL: Json = {
  dateShipped: "2026-12-01", carrierId: "other", carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1001", customerPo: "PO-77", employeeName: "Hugo Ayala",
  ...TICKED, transportType: "room_temperature", temperatureF: null, poStatus: "full", notes: "", explanation: "",
};
async function draft(by = "hugo") { as(by); const [, body] = await call(CREATE()); return body.id as string; }
async function shipped(over: Json = {}, by = "hugo") {
  const id = await draft(by);
  const [status, body] = await call(SUBMIT(req("POST", { ...FULL, ...over, expectedUpdatedAt: stamp(id) }), ctx(id)));
  expect(status, JSON.stringify(body)).toBe(200);
  return { id, reference: body.reference as string };
}
const voidIt = (id: string) => call(VOID(req("POST", { reason: "Entered twice by mistake", expectedUpdatedAt: stamp(id) }), ctx(id)));

let n = 0;
const PHOTO = { fileName: "truck.jpg", fileSize: 2_000_000, mimeType: "image/jpeg" };
const urlFor = (id: string, name = "truck.jpg") => `https://store123.private.blob.vercel-storage.com/shipping/${id}/${name.replace(/\.(\w+)$/, `-${++n}.$1`)}`;
const token = (id: string, input: Json = PHOTO, pathname = `shipping/${id}/${input.fileName ?? "x"}`) =>
  call(TOKEN(req("POST", { type: "blob.generate-client-token", payload: { pathname, clientPayload: JSON.stringify(input), multipart: false } }), ctx(id)));
/** The second step: record a file that "was uploaded" into the private store. */
async function attach(id: string, input: Json = PHOTO, fileUrl = urlFor(id, input.fileName ?? "x.jpg")) {
  blob.stored.set(fileUrl, `bytes of ${input.fileName}`);
  return call(ATTACH(req("POST", { ...input, fileUrl }), ctx(id)));
}
/** Both steps, as the browser does them. Returns the attachment id. */
async function upload(id: string, input: Json = PHOTO) {
  expect((await token(id, input))[0]).toBe(200);
  const [status, body] = await attach(id, input);
  expect(status, JSON.stringify(body)).toBe(201);
  return body.id as string;
}
const remove = (id: string, attachmentId: string) => call(REMOVE(req("DELETE"), fctx(id, attachmentId)));

beforeEach(() => {
  vi.clearAllMocks();
  at("2026-12-01T18:00:00Z"); // Tuesday December 1, 2026, 10:00 AM Pacific
  resetDb();
  blob.stored.clear(); blob.tokens.length = 0; blob.deleted.length = 0; blob.attempted.length = 0; blob.failDelete = null; n = 0;
  seed("user", [...Object.entries(USERS).map(([id, u]) => ({ id, ...u, active: true })), { id: "old", name: "Olga Former", role: "SUPERVISOR", active: false }]);
  as("hugo");
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════════════════════════
describe("attachments: who may do what", () => {
  it("every new route: 401 without a session, 403 for a deactivated account, and nothing is written or deleted", async () => {
    const sent = await shipped();
    const d = await draft("hugo");
    const fileId = await upload(d);
    const routes: [string, () => Promise<Response>][] = [
      ["POST upload-token", () => TOKEN(req("POST", { type: "blob.generate-client-token", payload: { pathname: `shipping/${d}/a.jpg`, clientPayload: JSON.stringify(PHOTO) } }), ctx(d))],
      ["POST attachments", () => ATTACH(req("POST", { ...PHOTO, fileUrl: urlFor(d) }), ctx(d))],
      ["GET file", () => FILE(req("GET"), fctx(d, fileId))], ["GET file ?download=1", () => FILE(req("GET", undefined, `${URL0}/x?download=1`), fctx(d, fileId))],
      ["DELETE file", () => REMOVE(req("DELETE"), fctx(d, fileId))], ["GET pdf", () => PDF(req("GET"), ctx(sent.id))],
      ["GET export", () => EXPORT(req("GET", undefined, `${URL0}/export`))], ["GET export with filters", () => EXPORT(req("GET", undefined, `${URL0}/export?status=submitted&q=acme`))],
    ];
    const before = state();
    for (const [who, expected] of [[null, 401], ["old", 403]] as const) {
      as(who);
      for (const [name, run] of routes) expect((await run()).status, `${name} as ${who}`).toBe(expected);
    }
    expect(state()).toBe(before);
    expect(blob.attempted).toEqual([]);
    expect(blob.tokens).toHaveLength(1); // only the one from the upload above
  });

  it.each(["carlos", "hugo", "emma"])("on a DRAFT, %s (any role) may add a file and remove one — also on a draft someone else started", async (who) => {
    const d = await draft("ivan");
    as(who);
    const fileId = await upload(d);
    expect(files(d)).toHaveLength(1);
    expect(files(d)[0]).toMatchObject({ fileName: "truck.jpg", fileSize: 2_000_000, mimeType: "image/jpeg", uploadedById: who, uploadedByName: USERS[who].name, pathname: `shipping/${d}/truck-1.jpg` });
    const [, got] = await call(READ(req("GET"), ctx(d)));
    expect(got.canChangeFiles).toBe(true);
    expect(got.canPdf).toBe(false);
    expect(got.attachments).toEqual([{ id: fileId, fileName: "truck.jpg", fileSize: 2_000_000, mimeType: "image/jpeg", description: "", uploadedAt: "2026-12-01T18:00:00.000Z", uploadedByName: USERS[who].name, canRemove: true }]);
    // the storage address never reaches the browser
    expect(JSON.stringify(got)).not.toContain("blob.vercel-storage.com");
    const [status, out] = await remove(d, fileId);
    expect([status, out]).toEqual([200, { removed: "truck.jpg", fileDeleted: true }]);
    expect(files(d)).toHaveLength(0);
  });

  it("a photo does not change the draft's version, so it never makes someone's autosave stale", async () => {
    const d = await draft("hugo");
    const version = stamp(d);
    as("ivan");
    await upload(d);
    expect(stamp(d)).toBe(version);
    as("hugo");
    expect((await call(SAVE(req("PATCH", { customerName: "Still saves", expectedUpdatedAt: version }), ctx(d))))[0]).toBe(200);
  });

  it("after SUBMIT the shipment is locked: a non-admin can neither add nor remove; an admin can, and it is in the change log with the file name and who", async () => {
    const d = await draft("hugo");
    const first = await upload(d);
    await call(SUBMIT(req("POST", { ...FULL, expectedUpdatedAt: stamp(d) }), ctx(d)));
    const before = state();
    for (const who of ["hugo", "ivan", "emma"]) {
      as(who);
      const [s1, b1] = await token(d);
      expect([s1, b1.code], who).toEqual([403, "locked"]);
      expect(b1.error).toBe("This shipment is submitted and locked: only an admin can add or remove files.");
      expect((await attach(d))[0], who).toBe(403);
      expect((await remove(d, first))[0], who).toBe(403);
      const [, got] = await call(READ(req("GET"), ctx(d)));
      expect([got.canChangeFiles, got.attachments[0].canRemove, got.canPdf], who).toEqual([false, false, true]);
    }
    expect(state()).toBe(before);
    expect(blob.attempted).toEqual([]);

    as("carlos");
    at("2026-12-02T17:00:00Z");
    const second = await upload(d, { fileName: "bol.pdf", fileSize: 300_000, mimeType: "application/pdf", description: "Signed BOL" });
    expect(files(d).map((f) => f.fileName)).toEqual(["truck.jpg", "bol.pdf"]);
    const added = events(d).filter((e) => e.action === "attachment_added").pop()!;
    expect(added).toMatchObject({ userId: "carlos", userName: "Carlos Gomory", reference: "SHIP-2026-001", changes: [{ field: "attachment", from: null, to: "bol.pdf" }], note: "Signed BOL (added by an admin after the shipment was submitted)" });
    expect((await remove(d, first))[0]).toBe(200);
    expect(events(d).filter((e) => e.action === "attachment_removed").pop()).toMatchObject({ userName: "Carlos Gomory", changes: [{ field: "attachment", from: "truck.jpg", to: null }], note: "(removed by an admin after the shipment was submitted)" });
    expect(files(d).map((f) => f.id)).toEqual([second]);
    // The record itself was not touched: still submitted, same values
    expect(rec(d)).toMatchObject({ status: "submitted", customerName: "Acme Foods", correctedAt: null });
  });

  it("after VOID nobody can add or remove a file, admins included; the files stay and can still be opened", async () => {
    const d = await draft("hugo");
    const fileId = await upload(d);
    await call(SUBMIT(req("POST", { ...FULL, expectedUpdatedAt: stamp(d) }), ctx(d)));
    as("carlos");
    await voidIt(d);
    const before = state();
    for (const who of ["carlos", "chris", "hugo", "emma"]) {
      as(who);
      const [s1, b1] = await token(d);
      expect([s1, b1.error], who).toEqual([403, "This shipment is void: files can no longer be added or removed."]);
      expect((await attach(d))[0], who).toBe(403);
      expect((await remove(d, fileId))[0], who).toBe(403);
      const [, got] = await call(READ(req("GET"), ctx(d)));
      expect([got.canChangeFiles, got.attachments[0].canRemove], who).toEqual([false, false]);
      expect((await FILE(req("GET"), fctx(d, fileId))).status, who).toBe(200);
    }
    expect(state()).toBe(before);
    expect(blob.attempted).toEqual([]);
    expect(blob.stored.has(files(d)[0].fileUrl)).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("attachments: what may be attached", () => {
  it("the token step limits the token to that one type and 15 MB, in the shipment's own folder", async () => {
    const d = await draft();
    expect((await token(d))[0]).toBe(200);
    expect(blob.tokens).toEqual([{ allowedContentTypes: ["image/jpeg"], maximumSizeInBytes: 15 * 1024 * 1024, addRandomSuffix: true }]);
    const other = await draft("ivan");
    for (const pathname of [`shipping/${other}/truck.jpg`, "work-orders/x/truck.jpg", `quality/${d}/truck.jpg`, "truck.jpg"]) {
      const [status, body] = await token(d, PHOTO, pathname);
      expect([status, body.error], pathname).toEqual([400, "The file is not being stored with its shipment."]);
    }
    expect(blob.tokens).toHaveLength(1);
  });

  it("types: JPEG, PNG, WebP, HEIC and PDF are accepted; anything else is refused at both steps", async () => {
    const d = await draft();
    for (const [fileName, mimeType] of [["a.jpg", "image/jpeg"], ["b.png", "image/png"], ["c.webp", "image/webp"], ["d.heic", "image/heic"], ["e.heif", "image/heif"], ["f.pdf", "application/pdf"]]) await upload(d, { fileName, fileSize: 1000, mimeType });
    expect(files(d)).toHaveLength(6);
    for (const [fileName, mimeType] of [["x.gif", "image/gif"], ["x.svg", "image/svg+xml"], ["x.html", "text/html"], ["x.exe", "application/octet-stream"], ["x.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], ["x", ""]]) {
      const input = { fileName, fileSize: 1000, mimeType };
      expect((await token(d, input))[1].error, mimeType).toBe("That file type is not allowed. Use JPEG, PNG, WebP, HEIC or PDF.");
      expect((await attach(d, input))[0], mimeType).toBe(400);
    }
    expect(files(d)).toHaveLength(6);
  });

  it("size: up to 15 MB each; larger, empty or unsized files are refused", async () => {
    const d = await draft();
    await upload(d, { ...PHOTO, fileSize: 15 * 1024 * 1024 });
    for (const [fileSize, message] of [[15 * 1024 * 1024 + 1, "The file is too large (15 MB at most)."], [0, "The file is empty."], [-5, "The file is empty."], [1.5, "The file is empty."], ["big", "The file is empty."], [undefined, "The file is empty."]] as const) {
      const input = { ...PHOTO, fileSize };
      expect((await token(d, input))[1].error, String(fileSize)).toBe(message);
      expect((await attach(d, input))[1].error, String(fileSize)).toBe(message);
    }
    expect((await attach(d, { ...PHOTO, fileName: "" }))[1].error).toBe("The file has no name.");
    expect((await attach(d, { ...PHOTO, description: "x".repeat(501) }))[1].error).toBe("The description is too long (500 characters at most).");
    expect(files(d)).toHaveLength(1);
  });

  it("ten files per shipment: the eleventh is refused at both steps, and removing one frees a place", async () => {
    const d = await draft();
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) ids.push(await upload(d, { ...PHOTO, fileName: `photo-${i}.jpg` }));
    const [s1, b1] = await token(d);
    expect([s1, b1.error]).toEqual([400, "This shipment already has 10 files, the most allowed. Remove one first."]);
    expect((await attach(d))[0]).toBe(400);
    expect(files(d)).toHaveLength(10);
    // another shipment has its own ten
    const other = await draft("ivan");
    await upload(other);
    await remove(d, ids[3]);
    await upload(d, { ...PHOTO, fileName: "eleventh.jpg" });
    expect(files(d)).toHaveLength(10);
  });

  it("only a file uploaded into this shipment's own folder in the private store can be recorded, and only once", async () => {
    const d = await draft();
    const other = await draft("ivan");
    for (const fileUrl of [
      `https://store123.private.blob.vercel-storage.com/shipping/${other}/truck.jpg`, "https://store123.private.blob.vercel-storage.com/work-orders/abc/truck.jpg",
      `https://evil.example.com/shipping/${d}/truck.jpg`, `http://store123.private.blob.vercel-storage.com/shipping/${d}/truck.jpg`, `https://blob.vercel-storage.com.evil.example/shipping/${d}/truck.jpg`, "not a url", "", null, 42,
    ]) {
      const [status, body] = await call(ATTACH(req("POST", { ...PHOTO, fileUrl }), ctx(d)));
      expect([status, body.error], String(fileUrl)).toEqual([400, "That file was not uploaded for this shipment."]);
    }
    const fileUrl = urlFor(d);
    expect((await attach(d, PHOTO, fileUrl))[0]).toBe(201);
    const [status, body] = await attach(d, PHOTO, fileUrl);
    expect([status, body.error]).toEqual([409, "That file is already attached."]);
    expect(files(d)).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("attachments: reading, removing, discarding", () => {
  it("the file is streamed through the app to any signed-in user, inline or as a download; it is never cached", async () => {
    const d = await draft("hugo");
    const fileId = await upload(d, { fileName: "Dock photo 1.jpg", fileSize: 1000, mimeType: "image/jpeg" });
    as("emma");
    const res = await FILE(req("GET"), fctx(d, fileId));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("bytes of Dock photo 1.jpg");
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Content-Disposition")).toBe('inline; filename="Dock photo 1.jpg"');
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const saved = await FILE(req("GET", undefined, `${URL0}/x?download=1`), fctx(d, fileId));
    expect(saved.headers.get("Content-Disposition")).toBe('attachment; filename="Dock photo 1.jpg"');
  });

  it("404 for a shipment that does not exist, a file that does not exist, and a file asked for under another shipment", async () => {
    const d = await draft("hugo");
    const fileId = await upload(d);
    const other = await draft("ivan");
    for (const [name, c] of [["no such shipment", fctx("nope", fileId)], ["no such file", fctx(d, "nope")], ["another shipment's id", fctx(other, fileId)]] as const) {
      expect((await FILE(req("GET"), c)).status, name).toBe(404);
      as("carlos");
      expect((await call(REMOVE(req("DELETE"), c)))[0], name).toBe(404);
    }
    expect((await token("nope"))[0]).toBe(404);
    expect((await attach("nope"))[0]).toBe(404);
    expect(files(d)).toHaveLength(1);
    // The row is there but the store has lost the file: still a 404, not an error
    blob.stored.clear();
    expect((await FILE(req("GET"), fctx(d, fileId))).status).toBe(404);
  });

  it("adding and removing on a draft are in the change log too; removal deletes the stored file", async () => {
    const d = await draft("hugo");
    const fileId = await upload(d, { ...PHOTO, description: " Trailer floor " });
    const url = files(d)[0].fileUrl;
    expect(events(d).map((e) => [e.action, e.userName, e.note])).toEqual([["created", "Hugo Ayala", null], ["attachment_added", "Hugo Ayala", "Trailer floor"]]);
    as("ivan");
    await remove(d, fileId);
    expect(events(d).pop()).toMatchObject({ action: "attachment_removed", userName: "Ivan Diaz", changes: [{ field: "attachment", from: "truck.jpg", to: null }], note: null });
    expect(blob.deleted).toEqual([url]);
    expect(blob.stored.has(url)).toBe(false);
  });

  it("if the store cannot delete the file the removal still stands, and the answer says which file was left", async () => {
    const d = await draft();
    const fileId = await upload(d);
    blob.failDelete = () => true;
    const [status, out] = await remove(d, fileId);
    expect(status).toBe(200);
    expect(out).toEqual({ removed: "truck.jpg", fileDeleted: false, fileRemaining: `shipping/${d}/truck-1.jpg` });
    expect(files(d)).toHaveLength(0);
    expect(blob.attempted).toHaveLength(1);
  });

  it("discarding a draft deletes its attachment rows and their stored files", async () => {
    const d = await draft("hugo");
    await upload(d, { ...PHOTO, fileName: "one.jpg" });
    await upload(d, { ...PHOTO, fileName: "two.jpg" });
    const keep = await draft("ivan");
    await upload(keep, { ...PHOTO, fileName: "other.jpg" });
    const urls = files(d).map((f) => f.fileUrl);
    as("hugo");
    const [status, out] = await call(DISCARD(req("DELETE"), ctx(d)));
    expect([status, out]).toEqual([200, { discarded: true, filesDeleted: 2, filesRemaining: [] }]);
    expect(table("shippingRecord").map((r) => r.id)).toEqual([keep]);
    expect(files(d)).toHaveLength(0);
    expect(events(d)).toHaveLength(0);
    expect(blob.deleted).toEqual(urls);
    // the other shipment's file is untouched
    expect(files(keep)).toHaveLength(1);
    expect(blob.stored.size).toBe(1);
  });

  it("a failing delete during discard is reported by pathname; the draft is gone all the same", async () => {
    const d = await draft("hugo");
    await upload(d, { ...PHOTO, fileName: "one.jpg" });
    await upload(d, { ...PHOTO, fileName: "two.jpg" });
    await upload(d, { ...PHOTO, fileName: "three.jpg" });
    blob.failDelete = (url) => url.includes("two-");
    const [status, out] = await call(DISCARD(req("DELETE"), ctx(d)));
    expect(status).toBe(200);
    expect(out).toEqual({ discarded: true, filesDeleted: 2, filesRemaining: [`shipping/${d}/two-2.jpg`] });
    expect(blob.attempted).toHaveLength(3);
    expect(table("shippingRecord")).toHaveLength(0);
    expect(table("shippingAttachment")).toHaveLength(0);
  });

  it("discard keeps its rules: only the creator or an admin, never a submitted shipment — and then no file is touched", async () => {
    const d = await draft("hugo");
    await upload(d);
    as("ivan");
    expect((await call(DISCARD(req("DELETE"), ctx(d))))[0]).toBe(403);
    as("hugo");
    await call(SUBMIT(req("POST", { ...FULL, expectedUpdatedAt: stamp(d) }), ctx(d)));
    as("carlos");
    expect((await call(DISCARD(req("DELETE"), ctx(d))))[0]).toBe(409);
    expect(files(d)).toHaveLength(1);
    expect(blob.attempted).toEqual([]);
  });

  it("a draft with a photo on it is not an 'untouched empty draft': New shipment starts another", async () => {
    as("hugo");
    const [, first] = await call(CREATE());
    await upload(first.id);
    const [status, second] = await call(CREATE());
    expect(status).toBe(201);
    expect(second.id).not.toBe(first.id);
    expect(files(first.id)).toHaveLength(1);
  });

  it("copied, not shared: nothing of the Work Order or Quality attachment code, tables or folders is used", () => {
    const server = readFileSync(resolve(__dirname, "../../../../lib/shipping-server.ts"), "utf8");
    expect(server).not.toMatch(/work-orders|workOrder|quality-attachments|qualityAttachment/);
    expect(server).not.toMatch(/@\/lib\/task|ruleInstance|taskRule/);
    for (const route of ["[id]/attachments/route.ts", "[id]/attachments/upload-token/route.ts", "[id]/attachments/[attachmentId]/route.ts", "[id]/pdf/route.ts", "export/route.ts"]) {
      expect(readFileSync(resolve(__dirname, "..", route), "utf8"), route).not.toMatch(/work-orders|quality-server|quality-attachments/);
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the PDF route", () => {
  it("a draft has no PDF", async () => {
    const d = await draft();
    const [status, body] = await call(PDF(req("GET"), ctx(d)));
    expect([status, body.code, body.error]).toEqual([409, "draft", "A draft has no PDF. Submit the shipment first."]);
    expect((await call(PDF(req("GET"), ctx("nope"))))[0]).toBe(404);
  });

  it("a submitted shipment: any user gets its layout, named after the reference, with every part of the record", async () => {
    const d = await draft("hugo");
    await upload(d, { fileName: "trailer.jpg", fileSize: 2_400_000, mimeType: "image/jpeg", description: "Trailer floor" });
    at("2026-12-01T22:05:00Z");
    await call(SUBMIT(req("POST", { ...FULL, docCoa: false, transportType: "refrigerated", temperatureF: "44.5", poStatus: "partial", notes: "6 of 10 pallets; rest Friday.", explanation: "COA by email; reefer just started.", expectedUpdatedAt: stamp(d) }), ctx(d)));
    as("emma");
    at("2026-12-02T17:30:00Z");
    const [status, out] = await call(PDF(req("GET"), ctx(d)));
    expect(status).toBe(200);
    expect(out.filename).toBe("SHIP-2026-001.pdf");
    const text = (out.html as string).replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
    for (const part of [
      "SHIP-2026-001", "SUBMITTED", "Date shipped 12/01/2026", "Freight carrier FedEx Freight", "Customer name Acme Foods", "Customer invoice # INV-1001", "Customer PO # PO-77", "Employee name Hugo Ayala",
      "Submitted by Hugo Ayala", "Submitted on (Pacific) 12/01/2026, 2:05 PM PT", "Vehicle is Clean [X] Checked", "COA Included / Extension Letter [ ] NOT CHECKED", "Transport type Refrigerated", "Temperature 44.5°F",
      "Limit used 41°F or below", "Out of range YES — OUT OF RANGE (44.5°F is above 41°F)", "PO shipment status Partial PO Shipped (add detail in Notes)", "Notes 6 of 10 pallets; rest Friday.",
      "Explanation COA by email; reefer just started.", "Needs attention YES — 1 box is not checked; Temperature out of range (44.5°F, limit 41°F); Partial PO shipped", "Pictures 1 attached",
      "Attachments (1)", "trailer.jpg", "Trailer floor", "JPEG · 2.3 MB", "Change log (3)", "Submitted", "File added", "Generated 12/02/2026, 9:30 AM PT by Emma Employee", "Julian Bakery — Shipping", "Page 1 of",
    ]) expect(text, part).toContain(part);
    expect(text).not.toContain("VOID");
    expect(out.html).not.toContain("blob.vercel-storage.com");
    expect(out.html).not.toMatch(/facility/i);
  });

  it("a void shipment carries the VOID banner with who, when and the reason, and VOID in the footer of every page", async () => {
    const { id } = await shipped({ notes: "A long note. ".repeat(350) });
    as("carlos");
    at("2026-12-03T17:00:00Z");
    await voidIt(id);
    const [status, out] = await call(PDF(req("GET"), ctx(id)));
    expect(status).toBe(200);
    const html = out.html as string;
    expect(html).toContain("data-void-banner");
    expect(html).toContain("VOID — on 12/03/2026, 9:00 AM PT by Carlos Gomory. It is kept for the record.");
    expect(html).toContain("Reason: Entered twice by mistake");
    const footers = html.match(/<p class="footer">[\s\S]*?<\/p>/g)!;
    expect(footers.length).toBeGreaterThan(1);
    expect(footers.every((f) => f.includes("SHIP-2026-001 &nbsp;|&nbsp; VOID &nbsp;|&nbsp;"))).toBe(true);
    footers.forEach((f, i) => expect(f).toContain(`Page ${i + 1} of ${footers.length}`));
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the CSV export", () => {
  const row = (id: string, over: Json): Json => ({
    id, reference: `SHIP-2026-${id.padStart(3, "0")}`, status: "submitted", dateShipped: new Date("2026-11-20T00:00:00Z"), carrierId: null, carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: `INV-${id}`,
    customerPo: "", employeeName: "Hugo Ayala", notes: "", ...TICKED, transportType: "room_temperature", temperatureF: null, temperatureLimitF: null, temperatureOutOfRange: false, poStatus: "full", uncheckedCount: 0, explanation: "",
    needsAttention: false, createdById: "hugo", createdByName: "Hugo Ayala", submittedById: "hugo", submittedByName: "Hugo Ayala", submittedAt: new Date("2026-11-20T22:05:00Z"), correctedAt: null, voidedAt: null, voidReason: null, ...over,
  });
  /** A small CSV reader: enough for quoted cells with commas, quotes and line breaks. */
  function parse(csv: string): string[][] {
    const rows: string[][] = [[]]; let cell = ""; let quoted = false;
    const body = csv;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (quoted) { if (ch === '"' && body[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
      else if (ch === '"') quoted = true;
      else if (ch === ",") { rows[rows.length - 1].push(cell); cell = ""; }
      else if (ch === "\r" && body[i + 1] === "\n") { rows[rows.length - 1].push(cell); cell = ""; rows.push([]); i++; }
      else cell += ch;
    }
    return rows.filter((r) => r.length > 0);
  }
  /** The file as text. Reading a response as text drops the byte order mark, so `bytes` keeps the file as it was sent. */
  const exportCsv = async (query = "") => {
    const res = await EXPORT(req("GET", undefined, `${URL0}/export${query ? `?${query}` : ""}`));
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { res, bytes, csv: new TextDecoder("utf-8", { ignoreBOM: false }).decode(bytes) };
  };
  const refsOf = (csv: string) => parse(csv).slice(1).map((r) => r[0]);
  async function listed(query = "") {
    const out: string[] = [];
    for (let page = 1; ; page++) {
      const [, body] = await call(LIST(req("GET", undefined, `${URL0}?${query}${query ? "&" : ""}page=${page}`)));
      out.push(...body.records.map((r: Json) => r.reference));
      if (page >= body.pages) return { refs: out, drafts: body.drafts as Json[] };
    }
  }

  beforeEach(() => {
    seed("shippingRecord", [
      row("1", { dateShipped: new Date("2026-11-30T00:00:00Z"), customerPo: "PO-8812" }),
      row("2", { dateShipped: new Date("2026-11-10T00:00:00Z"), customerName: "Zeta Market", carrierName: "Old Dominion", needsAttention: true, uncheckedCount: 2, docCoa: false, vehicleInsectFree: false, explanation: "COA late; one fly seen." }),
      row("3", { dateShipped: new Date("2026-09-02T00:00:00Z"), customerName: "Borealis Co-op" }),
      row("4", { dateShipped: new Date("2026-09-01T00:00:00Z"), customerName: "Older Than Ninety" }),
      row("5", { dateShipped: new Date("2026-11-25T00:00:00Z"), customerName: "Voided Inc", status: "void", needsAttention: true, poStatus: "partial", notes: "Half now.", voidedAt: new Date("2026-11-26T18:00:00Z"), voidReason: "Wrong customer" }),
      row("6", { dateShipped: new Date("2026-11-28T00:00:00Z"), customerName: "Hot Truck LLC", needsAttention: true, temperatureOutOfRange: true, transportType: "frozen", temperatureF: -2.5, temperatureLimitF: 0, correctedAt: new Date("2026-11-29T18:00:00Z") }),
      { ...row("d1", { reference: null, status: "draft", customerName: "Draft Customer", submittedAt: null, submittedById: null, submittedByName: "", needsAttention: true, uncheckedCount: 10 }), createdAt: new Date("2026-06-01T18:00:00Z") },
    ]);
    seed("shippingAttachment", [
      { id: "f1", recordId: "2", fileName: "a.jpg", fileUrl: "https://s.private.blob.vercel-storage.com/shipping/2/a.jpg", pathname: "shipping/2/a.jpg", uploadedAt: new Date() },
      { id: "f2", recordId: "2", fileName: "b.jpg", fileUrl: "https://s.private.blob.vercel-storage.com/shipping/2/b.jpg", pathname: "shipping/2/b.jpg", uploadedAt: new Date() },
      { id: "f3", recordId: "6", fileName: "c.pdf", fileUrl: "https://s.private.blob.vercel-storage.com/shipping/6/c.pdf", pathname: "shipping/6/c.pdf", uploadedAt: new Date() },
    ]);
  });

  it("any user gets a CSV file: UTF-8 with a BOM, named with the Pacific date, never cached", async () => {
    at("2026-12-02T03:30:00Z"); // December 1, 7:30 PM Pacific
    as("emma");
    const { res, csv, bytes } = await exportCsv();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="shipping-2026-12-01.csv"');
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(CSV_BOM.charCodeAt(0)).toBe(0xfeff);
    expect(csv.startsWith("Reference,Status,")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("every column is there, in order: the header, the ten boxes by their wording, and the rest", async () => {
    const { csv } = await exportCsv();
    const header = parse(csv)[0];
    expect(header).toEqual([
      "Reference", "Status", "Date shipped", "Freight carrier", "Customer name", "Customer invoice #", "Customer PO #", "Employee name", "Transport type", "Temperature (F)", "Temperature limit (F)", "Temperature out of range",
      ...VEHICLE_CHECKS.map((c) => c.label), ...DOCUMENT_CHECKS.map((c) => c.label),
      "Boxes not checked", "PO shipment status", "Explanation", "Notes", "Needs attention", "Attachments", "Submitted by", "Submitted date", "Submitted time (PT)", "Corrected date", "Voided date", "Void reason",
    ]);
    expect(header).toHaveLength(34);
    expect(header).toEqual(SHIP_COLUMNS.map((c) => c.label));
    expect(header.join(" ")).not.toMatch(/facility/i);
    expect(parse(csv).every((r) => r.length === 34)).toBe(true);
  });

  it("one flat row per shipment: Pacific dates, 12-hour times, Yes / No, counts", async () => {
    const { csv } = await exportCsv();
    const rows = parse(csv);
    const cell = (ref: string, column: string) => rows.find((r) => r[0] === ref)![rows[0].indexOf(column)];
    expect(rows.find((r) => r[0] === "SHIP-2026-002")).toEqual([
      "SHIP-2026-002", "Submitted", "11/10/2026", "Old Dominion", "Zeta Market", "INV-2", "", "Hugo Ayala", "Room Temperature", "", "", "No",
      "Yes", "Yes", "No", "Yes", "Yes", "No", "Yes", "Yes", "Yes", "Yes",
      "2", "Full PO Shipped", "COA late; one fly seen.", "", "Yes", "2", "Hugo Ayala", "11/20/2026", "2:05 PM", "", "", "",
    ]);
    expect([cell("SHIP-2026-006", "Transport type"), cell("SHIP-2026-006", "Temperature (F)"), cell("SHIP-2026-006", "Temperature limit (F)"), cell("SHIP-2026-006", "Temperature out of range"), cell("SHIP-2026-006", "Attachments"), cell("SHIP-2026-006", "Corrected date")])
      .toEqual(["Frozen", "-2.5", "0", "Yes", "1", "11/29/2026"]);
    expect([cell("SHIP-2026-005", "Status"), cell("SHIP-2026-005", "PO shipment status"), cell("SHIP-2026-005", "Voided date"), cell("SHIP-2026-005", "Void reason"), cell("SHIP-2026-005", "Attachments")])
      .toEqual(["Void", "Partial PO Shipped (add detail in Notes)", "11/26/2026", "Wrong customer", "0"]);
  });

  it("drafts are left out unless the status filter asks for drafts", async () => {
    expect(refsOf((await exportCsv()).csv)).toEqual(["SHIP-2026-001", "SHIP-2026-006", "SHIP-2026-005", "SHIP-2026-002", "SHIP-2026-003"]);
    expect((await exportCsv()).csv).not.toContain("Draft Customer");
    const onlyDrafts = parse((await exportCsv("status=draft")).csv);
    expect(onlyDrafts).toHaveLength(2);
    expect([onlyDrafts[1][0], onlyDrafts[1][1], onlyDrafts[1][4]]).toEqual(["", "Draft", "Draft Customer"]);
  });

  it("the filters are applied on the server and give exactly what the list shows, on every page of it", async () => {
    for (const query of ["", "from=2026-01-01", "from=2026-11-20&to=2026-11-28", "q=zeta", "q=inv-6", "q=po-88", "q=ship-2026-003", "carrier=old%20dominion", "status=submitted", "status=void", "attention=1", "attention=1&status=submitted", "q=nothing-like-this", "from=yesterday&status=everything"]) {
      const { refs } = await listed(query);
      expect(refsOf((await exportCsv(query)).csv), query || "(no filter)").toEqual(refs);
    }
    expect(refsOf((await exportCsv("q=zeta")).csv)).toEqual(["SHIP-2026-002"]);
    expect(refsOf((await exportCsv("attention=1")).csv)).toEqual(["SHIP-2026-006", "SHIP-2026-005", "SHIP-2026-002"]);
    expect(refsOf((await exportCsv("from=2026-01-01")).csv)).toContain("SHIP-2026-004");
    // The browser cannot name the shipments to export, and a page number does not cut the file
    expect(refsOf((await exportCsv("ids=4&id=4&reference=SHIP-2026-004")).csv)).not.toContain("SHIP-2026-004");
    expect(refsOf((await exportCsv("page=2")).csv)).toHaveLength(5);
  });

  it("the file holds every page of a long list", async () => {
    resetDb();
    seed("user", Object.entries(USERS).map(([id, u]) => ({ id, ...u, active: true })));
    seed("shippingRecord", Array.from({ length: 120 }, (_, i) => row(String(i + 1), { dateShipped: new Date(Date.UTC(2026, 10, 1 + (i % 30))), submittedAt: new Date(Date.UTC(2026, 10, 1 + (i % 30), 12, 0, i)) })));
    const { refs } = await listed();
    expect(refs).toHaveLength(120);
    expect(refsOf((await exportCsv()).csv)).toEqual(refs);
  });

  it("no cell a spreadsheet would run: text starting with =, +, - or @ gets a leading apostrophe; commas, quotes and line breaks are quoted", async () => {
    resetDb();
    seed("user", Object.entries(USERS).map(([id, u]) => ({ id, ...u, active: true })));
    seed("shippingRecord", [row("9", {
      customerName: '=HYPERLINK("http://evil.example","Click")', invoiceNumber: "+1-555-0100", customerPo: "-5", employeeName: "@SUM(A1:A9)", carrierName: 'Smith, "Bob" & Sons', notes: "Line one\nLine two, with a comma",
      explanation: "\t=cmd", voidReason: "=1+1", status: "void", voidedAt: new Date("2026-11-21T18:00:00Z"), transportType: "frozen", temperatureF: -10, temperatureLimitF: 0,
    })]);
    const { csv } = await exportCsv();
    const [header, data] = parse(csv);
    const cell = (column: string) => data[header.indexOf(column)];
    expect(cell("Customer name")).toBe(`'=HYPERLINK("http://evil.example","Click")`);
    expect(cell("Customer invoice #")).toBe("'+1-555-0100");
    expect(cell("Customer PO #")).toBe("'-5");
    expect(cell("Employee name")).toBe("'@SUM(A1:A9)");
    expect(cell("Explanation")).toBe("'\t=cmd");
    expect(cell("Void reason")).toBe("'=1+1");
    expect(cell("Freight carrier")).toBe('Smith, "Bob" & Sons');
    expect(cell("Notes")).toBe("Line one\nLine two, with a comma");
    // A real number stays a number: a freezer reading below zero is not text
    expect(cell("Temperature (F)")).toBe("-10");
    expect(csv).toContain('"Smith, ""Bob"" & Sons"');
    for (const line of csv.split("\r\n")) for (const c of line.split(",")) expect(/^[=+@]/.test(c), c).toBe(false);
  });
});
