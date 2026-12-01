export const dynamic = "force-dynamic";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { shippingCan } from "@/lib/shipping";
import { ShipmentPage } from "../ShipmentPage";

// One shipment: the form while it is a draft, the read-only record once it is submitted.
export default async function Shipment({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session || !shippingCan.use({ id: session.user.id, role: session.user.role })) redirect("/login");
  return <ShipmentPage id={params.id} />;
}
