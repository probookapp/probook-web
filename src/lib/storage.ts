import { AwsClient } from "aws4fetch";

// Uploaded images (company logos, product photos) live in a Cloudflare R2
// bucket served publicly at R2_PUBLIC_URL (files.probookapp.net in production).
//
// That address is our own domain, so what lands there must be inert: only
// raster images are accepted, recognised by their bytes (never by the name or
// type the browser sent), and stored under an extension we choose. An HTML or
// SVG file served from a probookapp.net subdomain would run script on it.

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** A rejected upload: the route answers 400 with this message. */
export class InvalidUploadError extends Error {}

type ImageKind = { ext: string; contentType: string };

/** Identify a PNG, JPEG, GIF or WebP by its signature; anything else is null. */
export function detectImage(bytes: Uint8Array): ImageKind | null {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: "png", contentType: "image/png" };
  if (starts([0xff, 0xd8, 0xff])) return { ext: "jpg", contentType: "image/jpeg" };
  if (starts([0x47, 0x49, 0x46, 0x38])) return { ext: "gif", contentType: "image/gif" };
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return { ext: "webp", contentType: "image/webp" };
  }
  return null;
}

function config() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  const publicUrl = process.env.R2_PUBLIC_URL?.replace(/\/+$/, "");
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicUrl) {
    throw new Error("Missing R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET or R2_PUBLIC_URL");
  }
  return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl };
}

let _client: AwsClient | null = null;

/**
 * The bucket for files that must never be public (data exports): no custom
 * domain, no public access, so even a leaked key name serves nothing. Kept
 * apart from R2_BUCKET, which files.probookapp.net serves to anyone.
 */
function privateBucket(): string {
  const bucket = process.env.R2_PRIVATE_BUCKET;
  if (!bucket) throw new Error("Missing R2_PRIVATE_BUCKET");
  return bucket;
}

function client(accessKeyId: string, secretAccessKey: string) {
  _client ??= new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
  return _client;
}

function objectUrl(accountId: string, bucket: string, key: string) {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return `https://${accountId}.r2.cloudflarestorage.com/${bucket}/${path}`;
}

function inlineDriver() {
  // The test environment has no bucket, so the file goes into the row itself
  // as a data: URL — a shape the app already stores and restores (see
  // api/export). Never in production: a database full of images is exactly
  // what the bucket is for. CI runs a production build with E2E_TEST_MODE=1
  // (never set on a real deployment), and has no bucket either.
  return (
    process.env.STORAGE_DRIVER === "inline" &&
    (process.env.NODE_ENV !== "production" || process.env.E2E_TEST_MODE === "1")
  );
}

/**
 * Store an image and return the public URL to save on the row.
 *
 * `baseName` is the name without extension (e.g. "logo", a product id); the
 * extension comes from the detected format. The URL carries a version query
 * so a replaced image is not served stale from Cloudflare's or the browser's
 * cache — the object itself is cached for a year.
 */
export async function uploadImage(
  tenantId: string,
  folder: string,
  baseName: string,
  file: Uint8Array,
): Promise<string> {
  if (file.byteLength === 0) throw new InvalidUploadError("Empty file");
  if (file.byteLength > MAX_UPLOAD_BYTES) {
    throw new InvalidUploadError(`File too large (max ${MAX_UPLOAD_BYTES / 1024 / 1024} MB)`);
  }
  const kind = detectImage(file);
  if (!kind) throw new InvalidUploadError("Only PNG, JPEG, GIF and WebP images are accepted");

  if (inlineDriver()) {
    return `data:${kind.contentType};base64,${Buffer.from(file).toString("base64")}`;
  }

  const { accountId, accessKeyId, secretAccessKey, bucket, publicUrl } = config();
  const key = `${tenantId}/${folder}/${baseName}.${kind.ext}`;
  const res = await client(accessKeyId, secretAccessKey).fetch(objectUrl(accountId, bucket, key), {
    method: "PUT",
    body: new Blob([file as Uint8Array<ArrayBuffer>], { type: kind.contentType }),
    headers: {
      "Content-Type": kind.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
  if (!res.ok) throw new Error(`Storage upload failed: ${res.status} ${await res.text()}`);

  return `${publicUrl}/${key}?v=${Date.now()}`;
}

/**
 * Delete the object behind a URL saved by uploadImage. URLs that are not in
 * our bucket (inline data: images, addresses from before the move to R2) are
 * left alone: there is nothing of ours to remove.
 */
export async function deleteStoredImage(storedUrl: string | null | undefined): Promise<void> {
  if (!storedUrl || inlineDriver()) return;
  const { accountId, accessKeyId, secretAccessKey, bucket, publicUrl } = config();
  if (!storedUrl.startsWith(`${publicUrl}/`)) return;
  const key = decodeURIComponent(storedUrl.slice(publicUrl.length + 1).split("?")[0]);
  const res = await client(accessKeyId, secretAccessKey).fetch(objectUrl(accountId, bucket, key), {
    method: "DELETE",
  });
  // 404: already gone, which is what we wanted.
  if (!res.ok && res.status !== 404) {
    throw new Error(`Storage delete failed: ${res.status} ${await res.text()}`);
  }
}

/**
 * Remove every object a business stored (all under "<tenantId>/"). Returns how
 * many were deleted. Used when the business itself is deleted: its logo and
 * product photos would otherwise stay public in the bucket forever.
 */
export async function deleteTenantFiles(tenantId: string): Promise<number> {
  if (inlineDriver() || !tenantId || tenantId.includes("/")) return 0;
  const { bucket } = config();
  // The public images, then the private exports when that bucket is set up.
  let deleted = await deletePrefix(bucket, tenantId);
  const exportsBucket = process.env.R2_PRIVATE_BUCKET;
  if (exportsBucket && exportsBucket !== bucket) deleted += await deletePrefix(exportsBucket, tenantId);
  return deleted;
}

async function deletePrefix(bucket: string, tenantId: string): Promise<number> {
  const { accountId, accessKeyId, secretAccessKey } = config();
  const s3 = client(accessKeyId, secretAccessKey);
  const prefix = `${tenantId}/`;
  let deleted = 0;
  let token: string | null = null;
  do {
    const params = new URLSearchParams({ "list-type": "2", prefix });
    if (token) params.set("continuation-token", token);
    const list = await s3.fetch(`https://${accountId}.r2.cloudflarestorage.com/${bucket}?${params}`);
    if (!list.ok) throw new Error(`Storage list failed: ${list.status} ${await list.text()}`);
    const xml = await list.text();
    const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) =>
      m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    );
    for (const key of keys) {
      // Only ever this business's folder, whatever the listing says.
      if (!key.startsWith(prefix)) continue;
      const res = await s3.fetch(objectUrl(accountId, bucket, key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        throw new Error(`Storage delete failed: ${res.status} ${await res.text()}`);
      }
      deleted++;
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    token = truncated ? (xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? null) : null;
  } while (token);
  return deleted;
}

/**
 * Store a file that must not be public (a data export) in the private bucket,
 * under the business's folder so deleting the business removes it too.
 * Returns a reference to keep on the row ("r2:<key>"), never a URL: it is read
 * back through `readPrivateFile`, by an audited admin route. The key also
 * carries 128 random bits, a second lock behind the bucket having no public
 * access at all.
 */
export async function storePrivateFile(
  tenantId: string,
  folder: string,
  name: string,
  bytes: Uint8Array,
  contentType: string
): Promise<string> {
  if (inlineDriver()) return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
  const { accountId, accessKeyId, secretAccessKey } = config();
  const bucket = privateBucket();
  const random = crypto.getRandomValues(new Uint8Array(16));
  const token = Buffer.from(random).toString("hex");
  const key = `${tenantId}/${folder}/${token}-${name}`;
  const res = await client(accessKeyId, secretAccessKey).fetch(objectUrl(accountId, bucket, key), {
    method: "PUT",
    body: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: contentType }),
    headers: { "Content-Type": contentType, "Cache-Control": "private, no-store" },
  });
  if (!res.ok) throw new Error(`Storage upload failed: ${res.status} ${await res.text()}`);
  return `r2:${key}`;
}

/** The bytes behind a reference made by `storePrivateFile` (or a data: URL). */
export async function readPrivateFile(ref: string): Promise<Uint8Array | null> {
  if (ref.startsWith("data:")) return new Uint8Array(Buffer.from(ref.split(",")[1] ?? "", "base64"));
  if (!ref.startsWith("r2:")) return null;
  const { accountId, accessKeyId, secretAccessKey } = config();
  const bucket = privateBucket();
  const res = await client(accessKeyId, secretAccessKey).fetch(objectUrl(accountId, bucket, ref.slice(3)));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Storage read failed: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * The bytes of an image the app stored (a public R2 URL, an older URL, or an
 * inline data: URL), for copying into an export. Null when it cannot be had.
 */
export async function readStoredImage(stored: string | null | undefined): Promise<{ bytes: Uint8Array; ext: string } | null> {
  if (!stored) return null;
  try {
    if (stored.startsWith("data:")) {
      const [meta, data] = stored.split(",");
      const ext = (meta.match(/image\/(\w+)/)?.[1] ?? "bin").replace("jpeg", "jpg");
      return { bytes: new Uint8Array(Buffer.from(data ?? "", "base64")), ext };
    }
    const res = await fetch(stored);
    if (!res.ok) return null;
    const path = new URL(stored).pathname;
    const ext = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1).toLowerCase() : "bin";
    return { bytes: new Uint8Array(await res.arrayBuffer()), ext };
  } catch {
    return null;
  }
}

/** True when two stored URLs point at the same object (versions aside). */
export function sameStoredObject(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.split("?")[0] === b.split("?")[0];
}
