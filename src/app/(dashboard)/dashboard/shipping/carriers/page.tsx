export const dynamic = "force-dynamic";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { shippingCan } from "@/lib/shipping";
import { CarriersPage } from "../CarriersPage";

// The carrier list used by the shipping form. Supervisors and admins only (the routes check it again).
export default async function ShippingCarriers() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (!shippingCan.editCarriers({ id: session.user.id, role: session.user.role })) redirect("/dashboard/shipping");
  return <CarriersPage />;
}
