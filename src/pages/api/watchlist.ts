import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth/next";
import { authOptions } from "./auth/[...nextauth]";
import { redis } from "@/lib/redis";

type Data =
  | { ok: true; ids: number[] }
  | { ok: false; error: string };

function keyForUser(userId: string) {
  return `watchlist:${userId}`;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse<Data>) {
  const session = await getServerSession(req, res, authOptions);
  const userId = (session?.user as any)?.id || session?.user?.email;

  if (!userId) {
    return res.status(401).json({ ok: false, error: "Not authenticated" });
  }

  const key = keyForUser(String(userId));

  if (req.method === "GET") {
    const ids = (await redis.get<number[]>(key)) ?? [];
    return res.status(200).json({ ok: true, ids });
  }

  if (req.method === "POST") {
    try {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
      const action = body?.action as "add" | "remove" | "set";
      const id = Number(body?.id);
      const idsInput = body?.ids as number[] | undefined;

      const current = (await redis.get<number[]>(key)) ?? [];
      let next = current;

      if (action === "add" && Number.isFinite(id)) {
        next = Array.from(new Set([...current, id]));
      } else if (action === "remove" && Number.isFinite(id)) {
        next = current.filter((x) => x !== id);
      } else if (action === "set" && Array.isArray(idsInput)) {
        next = Array.from(new Set(idsInput.map(Number).filter(Number.isFinite)));
      } else {
        return res.status(400).json({ ok: false, error: "Invalid payload" });
      }

      await redis.set(key, next); // fără expirare: rămâne pe user
      return res.status(200).json({ ok: true, ids: next });
    } catch {
      return res.status(400).json({ ok: false, error: "Bad JSON" });
    }
  }

  return res.status(405).json({ ok: false, error: "Method not allowed" });
}