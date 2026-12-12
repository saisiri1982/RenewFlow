
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "crypto";

const app = express();

const PORT = Number(process.env.PORT) || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD;
const SESSION_SECRET = process.env.SESSION_SECRET;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const isProduction = process.env.NODE_ENV === "production";

if (!APP_PASSWORD || !SESSION_SECRET) {
  throw new Error("Missing APP_PASSWORD or SESSION_SECRET in .env");
}

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  throw new Error("Missing Supabase environment variables");
}

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SECRET_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  }
);

app.use(cors({
  origin: FRONTEND_URL.split(",").map(value => value.trim()),
  credentials: true
}));

app.use(express.json({ limit: "1mb" }));

// --------------------------------------------------
// AUTHENTICATION HELPERS
// --------------------------------------------------

const COOKIE_NAME = "renewflow_session";
const SESSION_DURATION = 8 * 60 * 60 * 1000;

function safeCompare(a: string, b: string): boolean {
  const first = Buffer.from(a);
  const second = Buffer.from(b);

  return first.length === second.length &&
    timingSafeEqual(first, second);
}

function createSessionToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      expires: Date.now() + SESSION_DURATION
    })
  ).toString("base64url");

  const signature = createHmac("sha256", SESSION_SECRET!)
    .update(payload)
    .digest("base64url");

  return `${payload}.${signature}`;
}

function verifySession(token: string): boolean {
  try {
    const parts = token.split(".");

    if (parts.length !== 2) return false;

    const [payload, signature] = parts;

    const expectedSignature = createHmac("sha256", SESSION_SECRET!)
      .update(payload)
      .digest("base64url");

    if (!safeCompare(signature, expectedSignature)) {
      return false;
    }

    const decoded = JSON.parse(
      Buffer.from(payload, "base64url").toString()
    );

    return typeof decoded.expires === "number" &&
      decoded.expires > Date.now();
  } catch {
    return false;
  }
}

function getSessionCookie(req: Request): string | undefined {
  const cookieHeader = req.headers.cookie || "";

  const cookie = cookieHeader
    .split(";")
    .map(value => value.trim())
    .find(value => value.startsWith(`${COOKIE_NAME}=`));

  return cookie?.slice(COOKIE_NAME.length + 1);
}

function setSessionCookie(res: Response, token: string) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    maxAge: SESSION_DURATION,
    path: "/"
  });
}

function clearSessionCookie(res: Response) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    path: "/"
  });
}

function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const token = getSessionCookie(req);

  if (!token || !verifySession(token)) {
    return res.status(401).json({
      error: "Please log in to access RenewFlow"
    });
  }

  next();
}

// --------------------------------------------------
// AUTHENTICATION ROUTES
// --------------------------------------------------

app.post("/api/auth/login", (req, res) => {
  const password = req.body?.password;

  if (
    typeof password !== "string" ||
    !safeCompare(password, APP_PASSWORD!)
  ) {
    return res.status(401).json({
      error: "Incorrect password"
    });
  }

  const token = createSessionToken();

  setSessionCookie(res, token);

  return res.json({
    message: "Login successful"
  });
});

app.get("/api/auth/session", requireAuth, (_req, res) => {
  return res.json({
    authenticated: true
  });
});

app.post("/api/auth/logout", (_req, res) => {
  clearSessionCookie(res);

  return res.json({
    message: "Logged out successfully"
  });
});

// --------------------------------------------------
// PROTECT CONTRACT ROUTES
// --------------------------------------------------

app.use("/api/contracts", requireAuth);

// --------------------------------------------------
// DATE HELPERS
// --------------------------------------------------

function calculateDeadline(
  renewalDate: string,
  noticeDays: number
): string {
  const date = new Date(`${renewalDate}T00:00:00.000Z`);

  date.setUTCDate(date.getUTCDate() - noticeDays);

  return date.toISOString().slice(0, 10);
}

function isValidDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get("/health", (_req, res) => {
  res.json({
    status: "RenewFlow backend is running"
  });
});

// --------------------------------------------------
// GET ALL CONTRACTS
// --------------------------------------------------

app.get("/api/contracts", async (_req, res) => {
  const { data, error } = await supabase
    .from("contracts")
    .select("*")
    .order("renewal_date", { ascending: true });

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.json(data);
});

// --------------------------------------------------
// GET ONE CONTRACT
// --------------------------------------------------

app.get("/api/contracts/:id", async (req, res) => {
  const id = String(req.params.id);

  const { data, error } = await supabase
    .from("contracts")
    .select("*")
    .eq("id", id)
    .single();

  if (error) {
    return res.status(404).json({ error: "Contract not found" });
  }

  return res.json(data);
});

// --------------------------------------------------
// ADD CONTRACT
// --------------------------------------------------

app.post("/api/contracts", async (req, res) => {
  const {
    vendor_name,
    contract_name,
    contract_value,
    currency,
    billing_frequency,
    start_date,
    renewal_date,
    notice_period_days,
    auto_renew,
    owner_email,
    notes
  } = req.body;

  if (
    typeof vendor_name !== "string" ||
    !vendor_name.trim() ||
    typeof contract_name !== "string" ||
    !contract_name.trim() ||
    !isValidDate(renewal_date)
  ) {
    return res.status(400).json({
      error: "Valid vendor name, contract name and renewal date are required"
    });
  }

  const days = Number(notice_period_days ?? 30);
  const value = Number(contract_value ?? 0);

  if (
    !Number.isInteger(days) ||
    days < 0 ||
    days > 365 ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return res.status(400).json({
      error: "Invalid contract value or notice period"
    });
  }

  if (start_date && !isValidDate(start_date)) {
    return res.status(400).json({
      error: "Invalid start date"
    });
  }

  const cancellation_deadline = calculateDeadline(renewal_date, days);

  const { data, error } = await supabase
    .from("contracts")
    .insert([{
      vendor_name: vendor_name.trim(),
      contract_name: contract_name.trim(),
      contract_value: value,
      currency: currency ?? "INR",
      billing_frequency: billing_frequency ?? "Yearly",
      start_date: start_date || null,
      renewal_date,
      notice_period_days: days,
      cancellation_deadline,
      auto_renew: auto_renew ?? false,
      owner_email: owner_email || null,
      notes: notes || null
    }])
    .select()
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.status(201).json(data);
});

// --------------------------------------------------
// UPDATE CONTRACT
// --------------------------------------------------

app.put("/api/contracts/:id", async (req, res) => {
  const id = String(req.params.id);

  const allowedFields = [
    "vendor_name",
    "contract_name",
    "contract_value",
    "currency",
    "billing_frequency",
    "start_date",
    "renewal_date",
    "notice_period_days",
    "auto_renew",
    "owner_email",
    "notes",
    "status"
  ];

  const updates: Record<string, unknown> = {};

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      updates[field] = req.body[field];
    }
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({
      error: "No valid fields provided for update"
    });
  }

  if (
    updates.vendor_name !== undefined &&
    (typeof updates.vendor_name !== "string" ||
      !updates.vendor_name.trim())
  ) {
    return res.status(400).json({ error: "Invalid vendor name" });
  }

  if (
    updates.contract_name !== undefined &&
    (typeof updates.contract_name !== "string" ||
      !updates.contract_name.trim())
  ) {
    return res.status(400).json({ error: "Invalid contract name" });
  }

  if (
    updates.renewal_date !== undefined &&
    !isValidDate(updates.renewal_date)
  ) {
    return res.status(400).json({ error: "Invalid renewal date" });
  }

  if (
    updates.start_date !== undefined &&
    updates.start_date !== null &&
    !isValidDate(updates.start_date)
  ) {
    return res.status(400).json({ error: "Invalid start date" });
  }

  if (updates.notice_period_days !== undefined) {
    const days = Number(updates.notice_period_days);

    if (!Number.isInteger(days) || days < 0 || days > 365) {
      return res.status(400).json({ error: "Invalid notice period" });
    }

    updates.notice_period_days = days;
  }

  if (updates.contract_value !== undefined) {
    const value = Number(updates.contract_value);

    if (!Number.isFinite(value) || value < 0) {
      return res.status(400).json({ error: "Invalid contract value" });
    }

    updates.contract_value = value;
  }

  if (
    updates.status !== undefined &&
    !["active", "expired", "cancelled"].includes(String(updates.status))
  ) {
    return res.status(400).json({ error: "Invalid contract status" });
  }

  const { data: existing, error: fetchError } = await supabase
    .from("contracts")
    .select("renewal_date, notice_period_days")
    .eq("id", id)
    .single();

  if (fetchError || !existing) {
    return res.status(404).json({ error: "Contract not found" });
  }

  const renewalDate = String(
    updates.renewal_date ?? existing.renewal_date
  );

  const noticeDays = Number(
    updates.notice_period_days ?? existing.notice_period_days
  );

  updates.cancellation_deadline = calculateDeadline(
    renewalDate,
    noticeDays
  );

  updates.updated_at = new Date().toISOString();

  const { data, error } = await supabase
    .from("contracts")
    .update(updates)
    .eq("id", id)
    .select()
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.json(data);
});

// --------------------------------------------------
// DELETE CONTRACT
// --------------------------------------------------

app.delete("/api/contracts/:id", async (req, res) => {
  const id = String(req.params.id);

  const { error } = await supabase
    .from("contracts")
    .delete()
    .eq("id", id);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.json({
    message: "Contract deleted successfully"
  });
});

// --------------------------------------------------
// START SERVER
// --------------------------------------------------

app.listen(PORT, () => {
  console.log("----------------------------------");
  console.log("       R E N E W F L O W");
  console.log("----------------------------------");
  console.log(`Backend running on port ${PORT}`);
  console.log("Password-protected API enabled");
});
