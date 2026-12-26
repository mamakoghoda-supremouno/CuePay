import { requireClubStaff } from "@/lib/auth";
import { realtimeBus, type HouseRealtimeEvent } from "@/lib/realtime";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let clubId: string;
  let accountId: string;
  try {
    const staff = await requireClubStaff();
    clubId = staff.clubId;
    accountId = staff.account.id;
  } catch {
    return new Response("Unauthorized", { status: 401 });
  }

  const clubChannel = `club:${clubId}`;
  const accountChannel = `account:${accountId}`;
  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // disconnected
        }
      };

      send("connected", { clubId, serverTime: new Date().toISOString() });

      const onEvent = (evt: HouseRealtimeEvent) => {
        if (evt.type === "account_locked") {
          send("account_locked", evt);
          cleanup?.();
          try {
            controller.close();
          } catch {
            // ignore
          }
          return;
        }
        send("update", evt);
      };

      realtimeBus.on(clubChannel, onEvent);
      realtimeBus.on(accountChannel, onEvent);
      const heartbeat = setInterval(() => {
        send("ping", { serverTime: new Date().toISOString() });
      }, 20_000);

      cleanup = () => {
        clearInterval(heartbeat);
        realtimeBus.off(clubChannel, onEvent);
        realtimeBus.off(accountChannel, onEvent);
      };

      req.signal.addEventListener("abort", () => {
        cleanup?.();
        try {
          controller.close();
        } catch {
          // ignore
        }
      });
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
