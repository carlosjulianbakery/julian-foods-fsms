import { shippingOptions, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";

// GET /api/shipping/options — what the form needs: the carriers in use, customer names to suggest (from submitted,
// non-void shipments), today's Pacific date and the temperature limits.
export const GET = () => shippingRoute((actor) => shippingOptions(actor));
