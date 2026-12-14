import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { LegalPage } from "@/components/legal-page";
import { site } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy Policy",
  description: `How ${site.name} collects, uses and protects your personal information: your account, the books you create, payments and the services we rely on.`,
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      lastUpdated="December 13, 2026"
      intro={`This policy explains what personal information ${site.name} collects, why, who helps us process it, and the choices you have.`}
      contactPrompt="Questions about this policy or your personal information?"
      sections={[
        {
          number: "01",
          heading: "Who we are",
          body: `${site.name} (${site.domain}) is an online studio for creating ebooks. In this policy, "we" and "us" mean ${site.name}. You can reach us about privacy at ${site.contactEmail}.`,
        },
        {
          number: "02",
          heading: "What we collect",
          body: [
            "Account information: when you sign up, our sign-in provider collects your email address and, depending on how you sign in, your name and profile picture. We keep a copy of your email address, name, profile picture link and account ID in our own database to run your account.",
            "Your content: the ideas and instructions you type, the settings you choose, and what the studio creates for you: outlines, chapters (including the previous version of a regenerated chapter), titles, covers, coloring pages and exported files.",
            "Plan and credits: your plan, credit tier, subscription status and renewal date, your Stripe customer and subscription IDs, your credit balance, and a history of credit movements (for example, credits added at renewal or used for a book).",
            "Printed copies: when you order a printed copy of a book, Stripe collects at checkout the name, shipping address and phone number the copy is sent to, and your email address. We keep these with the order, together with the book ordered, the shipping speed, the amounts paid, the order status and the tracking details from the carrier.",
            "Payment information: payments are handled by Stripe. Your card details go directly to Stripe and are never stored on our servers.",
            "Technical information: to protect the Service against abuse, we use a one-way hashed (scrambled) version of your IP address to count requests for rate limits. We also collect anonymous page-view statistics, described below.",
            "If you joined the waiting list we ran before launch, we still hold the email address you gave us then. You can ask us to delete it at any time.",
          ],
        },
        {
          number: "03",
          heading: "How we use it",
          body: [
            "To provide the Service: to create your account and sign you in, generate, save, display and export your books, keep track of your credits, bill your subscription, and print, ship and charge for the printed copies you order.",
            "To keep the Service safe and working: to apply usage limits, prevent fraud and abuse, and investigate errors.",
            "To contact you about your account, your printed copy orders (confirmation, shipping and any refund), and important changes to the Service or our terms. Sign-in emails are sent by Clerk and payment receipts by Stripe on our behalf.",
            "We do not sell your personal information, we do not show ads, and we do not publish or share your books, except with our printing partner when you order a printed copy (see below).",
          ],
        },
        {
          number: "04",
          heading: "Service providers we use",
          body: [
            "We rely on a small number of providers to run the Service. Each one receives only the data it needs for its job:",
            "Clerk: sign-in and account management (your email, name, profile picture and sign-in sessions).",
            "Supabase: our database and file storage (your account record, books, chapters, covers, coloring pages, credit history, export files and the print files of the copies you order).",
            "OpenAI: text and image generation. When you create or regenerate content, the relevant parts of your book (your idea, settings, outline, chapter text and any instruction you write) are sent to OpenAI to produce the result.",
            "Stripe: subscription payments, one-off payments for printed copies, invoices and receipts (your email, name, payment details and billing history, and for printed copies the shipping address and phone number you enter at checkout).",
            "Lulu Press, Inc. (United States): printing and shipping of the printed copies you order. For each order it receives the print files of the book you ordered and the shipping name, address and phone number, and uses them only to print and ship that order. It does not receive your email address or your payment details.",
            "Resend: delivery of the emails we send ourselves from our own address (emails about your printed copy orders, and messages to people who joined our former waiting list).",
            "Vercel: hosting of the website and app, and privacy-friendly page-view analytics (Vercel Web Analytics).",
            "These providers process data on our behalf, under their own security and privacy terms. Some are based in the United States, so your data may be processed outside your country.",
          ],
        },
        {
          number: "05",
          heading: "Cookies and analytics",
          body: [
            "We use cookies that are needed to sign you in and keep you signed in. These are set by our sign-in provider, Clerk, and the Service cannot work without them.",
            "We measure page views with Vercel Web Analytics, which does not use cookies and does not track you across other websites. We do not use advertising or social-media tracking cookies.",
          ],
        },
        {
          number: "06",
          heading: "How long we keep data",
          body: [
            "We keep your account data and books for as long as your account exists, so you can come back to them.",
            "Deleting your account in your settings closes it: you can no longer sign in, and any running Pro plan ends. Your books and account record can still remain in our database after that. To have them erased as well, email us and we will delete them.",
            "We keep billing records (such as invoices and payment history held by Stripe) for as long as the law requires, even after your account is deleted. Printed copy orders, including the shipping name, address and phone number, are kept as billing records in the same way.",
          ],
        },
        {
          number: "07",
          heading: "Security",
          body: "Your data is stored with our providers using encrypted connections. Your books and files are private to your account: they are not public and can only be opened when you are signed in, or through temporary download links that expire. No system is perfectly secure, but we work to protect your information and limit who can access it.",
        },
        {
          number: "08",
          heading: "Your rights",
          body: [
            `Depending on where you live, you may have the right to access the personal information we hold about you, correct it, delete it, receive a copy of it, or object to or restrict how we use it. To make a request, email ${site.contactEmail} from the address on your account. We will answer within the time the law requires.`,
            "If you are not happy with our answer, you can also complain to the data protection authority in your country.",
          ],
        },
        {
          number: "09",
          heading: "Children",
          body: "The Service is not intended for children under 16, and we do not knowingly collect their personal information. If you believe a child has given us personal information, contact us and we will delete it.",
        },
        {
          number: "10",
          heading: "Changes to this policy",
          body: "If we change how we handle personal information, we will update this page and its date. For important changes, we will also tell signed-in users by email or in the app.",
        },
      ]}
    />
  );
}
