export const dynamic = "force-dynamic";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { shippingCan } from "@/lib/shipping";
import { ShippingHome } from "./ShippingHome";

// Shipping — the log of shipments. For every signed-in user; the server routes decide what each person may do.
export default async function ShippingPage() {
  const session = await getServerSession(authOptions);
  if (!session || !shippingCan.use({ id: session.user.id, role: session.user.role })) redirect("/login");
  return <ShippingHome />;
}
