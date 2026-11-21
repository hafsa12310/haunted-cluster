// Liveness probe for the container health check. Never contacts the Engine (14.1, 14.5).
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ status: 'ok', service: 'haunted-house' }, { status: 200 });
}
