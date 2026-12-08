import { serverFetch, isDbDown } from "@/lib/serverFetch";
import ContactUsClient from "./ContactUsClient";

/**
 * /contact-us — server-rendered contact page.
 * Contact settings (name, phone, email, address, headings) are fetched on
 * the server so the NAP details and form headings are crawler-visible in
 * the initial HTML (previously the whole page was client-rendered).
 */
export default async function ContactUsPage() {
  const contactData = await serverFetch("/contact/settings", 300);

  const initialContact = contactData && !isDbDown(contactData) && !Array.isArray(contactData)
    ? (contactData as Record<string, any>)
    : {};

  return <ContactUsClient initialContact={initialContact} />;
}
