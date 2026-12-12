
import "dotenv/config";
import type { Request, Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";

import { z } from "zod";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const MCP_ACCESS_TOKEN = process.env.MCP_ACCESS_TOKEN;

if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  throw new Error("Supabase environment variables are missing.");
}

if (!MCP_ACCESS_TOKEN) {
  throw new Error("MCP_ACCESS_TOKEN is missing from .env");
}

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SECRET_KEY
);

const TOOL_NAMES = [
  "add_contract",
  "update_contract",
  "get_contract",
  "list_upcoming_renewals",
  "flag_risks"
];

function calculateDeadline(
  renewalDate: string,
  noticePeriodDays: number
): string {
  const date = new Date(`${renewalDate}T00:00:00.000Z`);

  date.setUTCDate(date.getUTCDate() - noticePeriodDays);

  return date.toISOString().slice(0, 10);
}

function getToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysBetween(date: string): number {
  const today = new Date(`${getToday()}T00:00:00.000Z`);
  const target = new Date(`${date}T00:00:00.000Z`);

  return Math.ceil(
    (target.getTime() - today.getTime()) / 86400000
  );
}

function result(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2)
      }
    ]
  };
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: message
      }
    ]
  };
}

function isAuthorized(req: Request): boolean {
  const authorization = req.headers.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return false;
  }

  const providedToken = authorization.slice(7);

  const expected = Buffer.from(MCP_ACCESS_TOKEN!, "utf8");
  const provided = Buffer.from(providedToken, "utf8");

  if (expected.length !== provided.length) {
    return false;
  }

  return timingSafeEqual(expected, provided);
}

const app = createMcpExpressApp({
  host: "0.0.0.0",
  allowedHosts: [
    "renewflow-mcp.onrender.com",
    "localhost",
    "127.0.0.1"
  ]
});

/* ---------------- ADD CONTRACT ---------------- */

function registerTools(server: McpServer) {
  server.tool(
    "add_contract",
    "Add a new vendor contract to RenewFlow. Automatically calculates the cancellation notice deadline.",
    {
      vendor_name: z.string().min(1),
      contract_name: z.string().min(1),
      contract_value: z.number().nonnegative().default(0),
      currency: z.string().default("INR"),
      billing_frequency: z.string().default("Yearly"),
      start_date: z.string().nullable().optional(),
      renewal_date: z.string(),
      notice_period_days: z.number().int().nonnegative().default(30),
      auto_renew: z.boolean().default(false),
      owner_email: z.string().nullable().optional(),
      notes: z.string().nullable().optional()
    },
    async (input) => {
      try {
        const cancellationDeadline = calculateDeadline(
          input.renewal_date,
          input.notice_period_days
        );

        const { data, error } = await supabase
          .from("contracts")
          .insert({
            vendor_name: input.vendor_name,
            contract_name: input.contract_name,
            contract_value: input.contract_value,
            currency: input.currency,
            billing_frequency: input.billing_frequency,
            start_date: input.start_date ?? null,
            renewal_date: input.renewal_date,
            notice_period_days: input.notice_period_days,
            cancellation_deadline: cancellationDeadline,
            auto_renew: input.auto_renew,
            owner_email: input.owner_email ?? null,
            notes: input.notes ?? null,
            status: "active"
          })
          .select()
          .single();

        if (error) {
          return errorResult(error.message);
        }

        return result({
          message: "Contract successfully added to RenewFlow.",
          contract: data
        });
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Failed to add contract."
        );
      }
    }
  );

  /* ---------------- UPDATE CONTRACT ---------------- */

  server.tool(
    "update_contract",
    "Update an existing vendor contract. Recalculates the cancellation deadline when the renewal date or notice period changes.",
    {
      id: z.string().uuid(),
      vendor_name: z.string().optional(),
      contract_name: z.string().optional(),
      contract_value: z.number().nonnegative().optional(),
      currency: z.string().optional(),
      billing_frequency: z.string().optional(),
      start_date: z.string().nullable().optional(),
      renewal_date: z.string().optional(),
      notice_period_days: z.number().int().nonnegative().optional(),
      auto_renew: z.boolean().optional(),
      owner_email: z.string().nullable().optional(),
      notes: z.string().nullable().optional(),
      status: z.enum(["active", "expired", "cancelled"]).optional()
    },
    async (input) => {
      try {
        const { data: existing, error: fetchError } = await supabase
          .from("contracts")
          .select("*")
          .eq("id", input.id)
          .single();

        if (fetchError || !existing) {
          return errorResult("Contract not found.");
        }

        const renewalDate =
          input.renewal_date ?? existing.renewal_date;

        const noticePeriod =
          input.notice_period_days ?? existing.notice_period_days;

        const cancellationDeadline = calculateDeadline(
          renewalDate,
          noticePeriod
        );

        const updates = {
          ...input,
          cancellation_deadline: cancellationDeadline,
          updated_at: new Date().toISOString()
        };

        const { data, error } = await supabase
          .from("contracts")
          .update(updates)
          .eq("id", input.id)
          .select()
          .single();

        if (error) {
          return errorResult(error.message);
        }

        return result({
          message: "Contract successfully updated.",
          contract: data
        });
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Failed to update contract."
        );
      }
    }
  );

  /* ---------------- GET CONTRACT ---------------- */

  server.tool(
    "get_contract",
    "Retrieve complete details of a vendor contract using its contract ID.",
    {
      id: z.string().uuid()
    },
    async (input) => {
      try {
        const { data, error } = await supabase
          .from("contracts")
          .select("*")
          .eq("id", input.id)
          .single();

        if (error || !data) {
          return errorResult("Contract not found.");
        }

        return result({
          message: "Contract retrieved successfully.",
          contract: data
        });
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Failed to retrieve contract."
        );
      }
    }
  );

  /* ---------------- LIST UPCOMING RENEWALS ---------------- */

  server.tool(
    "list_upcoming_renewals",
    "List active contracts whose cancellation notice deadlines fall within the requested number of days.",
    {
      days_ahead: z.number().int().min(1).max(365).default(90)
    },
    async (input) => {
      try {
        const today = getToday();

        const future = new Date(`${today}T00:00:00.000Z`);
        future.setUTCDate(future.getUTCDate() + input.days_ahead);

        const endDate = future.toISOString().slice(0, 10);

        const { data, error } = await supabase
          .from("contracts")
          .select("*")
          .eq("status", "active")
          .gte("cancellation_deadline", today)
          .lte("cancellation_deadline", endDate)
          .order("cancellation_deadline", { ascending: true });

        if (error) {
          return errorResult(error.message);
        }

        return result({
          message: "Upcoming cancellation notice deadlines retrieved.",
          count: data?.length ?? 0,
          days_ahead: input.days_ahead,
          contracts: (data ?? []).map(contract => ({
            ...contract,
            days_until_deadline: daysBetween(
              contract.cancellation_deadline
            )
          }))
        });
      } catch (error) {
        return errorResult(
          error instanceof Error
            ? error.message
            : "Failed to list upcoming renewals."
        );
      }
    }
  );

  /* ---------------- FLAG RISKS ---------------- */

  server.tool(
    "flag_risks",
    "Analyze active contracts and flag auto-renewal, missed or approaching notice deadlines, and missing contract information.",
    {},
    async () => {
      try {
        const { data, error } = await supabase
          .from("contracts")
          .select("*")
          .eq("status", "active")
          .order("cancellation_deadline", { ascending: true });

        if (error) {
          return errorResult(error.message);
        }

        const risks = (data ?? [])
          .map(contract => {
            const contractRisks: string[] = [];

            const days = contract.cancellation_deadline
              ? daysBetween(contract.cancellation_deadline)
              : null;

            if (contract.auto_renew) {
              contractRisks.push(
                "Auto-renewal enabled: review contract before renewal."
              );
            }

            if (days !== null && days < 0) {
              contractRisks.push(
                "Cancellation notice deadline has already passed."
              );
            } else if (days !== null && days <= 30) {
              contractRisks.push(
                "Cancellation notice deadline is within 30 days."
              );
            }

            if (!contract.owner_email) {
              contractRisks.push(
                "Contract owner email is missing."
              );
            }

            if (!contract.cancellation_deadline) {
              contractRisks.push(
                "Cancellation deadline is missing."
              );
            }

            return {
              vendor_name: contract.vendor_name,
              contract_name: contract.contract_name,
              renewal_date: contract.renewal_date,
              cancellation_deadline: contract.cancellation_deadline,
              days_until_deadline: days,
              auto_renew: contract.auto_renew,
              contract_value: contract.contract_value,
              risks: contractRisks
            };
          })
          .filter(contract => contract.risks.length > 0);

        return result({
          message: "Contract risk analysis completed.",
          count: risks.length,
          risks
        });
      } catch (error) {
        return errorResult(
          error instanceof Error
            ? error.message
            : "Risk analysis failed."
        );
      }
    }
  );
}

/* ---------------- MCP HTTP ENDPOINT ---------------- */

app.post("/mcp", async (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({
      error: "Unauthorized: Invalid MCP access token."
    });
    return;
  }

  const server = new McpServer({
    name: "renewflow",
    version: "1.0.0"
  });

  registerTools(server);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  try {
    await server.connect(transport);

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request error:", error);

    if (!res.headersSent) {
      res.status(500).json({
        error: "Internal MCP server error."
      });
    }

    await transport.close();
    await server.close();
  }
});

/* ---------------- PROTECT GET AND DELETE ---------------- */

app.get("/mcp", (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({
      error: "Unauthorized."
    });
    return;
  }

  res.status(405).send("Method Not Allowed");
});

app.delete("/mcp", (req: Request, res: Response) => {
  if (!isAuthorized(req)) {
    res.status(401).json({
      error: "Unauthorized."
    });
    return;
  }

  res.status(405).send("Method Not Allowed");
});

/* ---------------- HEALTH CHECK ---------------- */

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    service: "RenewFlow MCP Server",
    tools: TOOL_NAMES
  });
});

/* ---------------- START SERVER ---------------- */

const PORT = Number(
  process.env.MCP_PORT || process.env.PORT || 3001
);

app.listen(PORT, () => {
  console.log(`RenewFlow MCP server running on port ${PORT}`);
  console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
  console.log("MCP bearer-token authentication is enabled.");
});
