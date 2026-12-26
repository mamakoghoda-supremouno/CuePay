import { getStore } from "@/lib/db";
import { realtimeBus, type HouseRealtimeEvent } from "@/lib/realtime";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const exists = await getStore().getSessionById(sessionId);
  if (!exists) {
    return new Response("Not found", { status: 404 });
  }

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

      send("connected", { sessionId, serverTime: new Date().toISOString() });

      const onSessionEvent = (evt: HouseRealtimeEvent) => {
        send("update", evt);
      };

      realtimeBus.on(`session:${sessionId}`, onSessionEvent);
      const heartbeat = setInterval(() => {
        send("ping", { serverTime: new Date().toISOString() });
      }, 20_000);

      cleanup = () => {
        clearInterval(heartbeat);
        realtimeBus.off(`session:${sessionId}`, onSessionEvent);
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
