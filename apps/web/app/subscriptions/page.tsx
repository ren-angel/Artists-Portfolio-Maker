import { Subscriptions } from "../../features/audience/Subscriptions";
import { brand, language } from "../../shared/lib/server";
import "../../shared/ui/ui.css";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/* Readers confirm or end email memberships here. The membership token stays
   in the URL fragment, so it never reaches server logs. */
export default async function SubscriptionsPage() {
  return <Subscriptions l={await language()} name={brand()} />;
}
