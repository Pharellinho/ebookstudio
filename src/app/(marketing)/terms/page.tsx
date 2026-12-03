import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { LegalPage } from "@/components/legal-page";
import { site } from "@/lib/site";
import { formats } from "@/lib/content";
import {
  CHAPTER_REWRITE_CREDITS,
  COVER_RUN_CREDITS,
  CREDIT_TIERS,
  creditsForNewBook,
  creditsForRegeneration,
} from "@/lib/billing/plans";

export const metadata: Metadata = pageMetadata({
  title: "Terms of Service",
  description: `The terms that apply when you use ${site.name}: accounts, the Free and Pro plans, credits, payments, cancellation and acceptable use.`,
  path: "/terms",
});

/* Prices are read from the same constants the app charges with, so this page
   cannot drift from the product. */
const tierList = CREDIT_TIERS.map(
  (tier) => `$${tier.price}/month for ${tier.credits.toLocaleString("en-US")} credits`,
).join(", ");

const bookPrices = formats
  .map((format) => `${format.name} ${creditsForNewBook(format.slug) ?? format.credits}`)
  .join(", ");

const regenFormats = formats.flatMap((format) => {
  const credits = creditsForRegeneration(format.slug);
  return credits === null ? [] : [{ name: format.name, credits }];
});
const regenPrices = regenFormats.map((format) => `${format.name} ${format.credits}`).join(", ");
const noRegenFormats = formats
  .filter((format) => creditsForRegeneration(format.slug) === null)
  .map((format) => format.name);

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      lastUpdated="December 3, 2026"
      intro={`These Terms apply when you use ${site.name}. By creating an account or using the site, you agree to them. If you do not agree, please do not use the service.`}
      contactPrompt="Questions about these Terms?"
      sections={[
        {
          number: "1.",
          heading: "The service and these Terms",
          body: [
            `${site.name} ("we", "us") runs the website at ${site.domain} and the signed-in studio where you plan, write, design and export ebooks (together, the "Service"). These Terms of Service ("Terms") are the agreement between you and us about the Service.`,
            "We may update these Terms as the product changes. When we do, we change the date at the top of this page, and for important changes we will also tell signed-in users by email or in the app. If you keep using the Service after an update, the updated Terms apply. If you do not accept them, you can cancel and stop using the Service.",
          ],
        },
        {
          number: "2.",
          heading: "Your account",
          body: [
            "You need an account to use the studio. Sign-in is handled by our authentication provider. Use an email address you control, keep your sign-in details safe, and tell us quickly if you think someone else has accessed your account. You are responsible for what happens under your account.",
            "If you open an account for a company or other organization, you confirm that you are allowed to accept these Terms on its behalf.",
            "We send important account and billing information by email. Please keep your email address up to date.",
          ],
        },
        {
          number: "3.",
          heading: "Plans: Free and Pro",
          body: [
            "Free: every account can create one complete ebook, once. You can read it in full in the studio. Downloading or exporting files (PDF, EPUB, DOCX and the full book pack), creating more books, extra cover runs, regeneration and the coloring book studio require Pro.",
            `Pro: one plan, sold as a monthly subscription in several credit tiers. The current tiers are ${tierList}. Every tier includes the same features; only the number of credits differs. Prices and tiers are shown on our Pricing page and at checkout, and the price you see at checkout is the one you pay.`,
          ],
        },
        {
          number: "4.",
          heading: "How credits work",
          body: [
            "Each paid month, your credit balance is reset to the amount of your tier. Unused credits do not roll over to the next month, and they have no cash value. Credits cannot be transferred, sold or exchanged for money.",
            `Credits are used when you ask the Service to do work. On Pro, a new ebook costs a fixed number of credits that depends on its format: ${bookPrices}. An extra run of three covers costs ${COVER_RUN_CREDITS} credits. Regenerating a single chapter costs ${CHAPTER_REWRITE_CREDITS} credits.`,
            `Regenerating a whole finished ebook rewrites every chapter from the same outline and keeps its title, subtitle and cover. It costs: ${regenPrices}.${
              noRegenFormats.length > 0
                ? ` Whole-book regeneration is not available for ${noRegenFormats.join(" and ")}s.`
                : ""
            } When you regenerate a chapter, you can switch back to its previous version for free.`,
            "Credits are taken when an action starts. If a book cannot be created, or a regeneration or cover run fails, the work is rolled back and the credits are returned to your balance automatically. If a book stops partway through writing, you can resume it without paying again. If you stop a whole-book regeneration yourself after it has started writing, the chapters already rewritten keep their new text and the credits are not returned.",
            "We may change the credit price of an action for the future. The price that applies is the one shown when you start the action.",
          ],
        },
        {
          number: "5.",
          heading: "Billing, upgrades and cancellation",
          body: [
            "Pro renews automatically every month on the same date until you cancel. Payments are processed by our payment provider, Stripe.",
            "You can move up to a bigger tier at any time. The upgrade applies immediately: you pay the price difference for the days left in the current month, and you receive the matching share of the extra credits for those same days. Your renewal date does not change, and at the next renewal your balance resets to the new tier.",
            "There is no self-serve move down to a smaller tier. To switch to a smaller tier, cancel and subscribe again to the tier you want once your current month has ended.",
            "You can cancel at any time from your account settings. Pro then stays active until the end of the month you already paid for, and does not renew. Until that date you can undo the cancellation and keep your plan. When Pro ends, any unused credits expire and your account returns to the Free plan.",
            "If a renewal payment fails, Stripe will try again for a while. Pro stays open during that time, but the new month starts with no credits until the payment goes through. If the payment never succeeds, Pro ends.",
            "We may change Pro prices or tiers. A price change for an existing subscription never applies to a month you have already paid for, and we will tell you before it applies to you.",
          ],
        },
        {
          number: "6.",
          heading: "Refunds and chargebacks",
          body: [
            "Because generation costs are incurred as soon as you use the Service, payments are not refundable, except where the law requires a refund. This does not affect any rights you have as a consumer under the law of your country.",
            "Failed generations are not charged: their credits are returned automatically, as described above.",
            "If a payment is refunded in full, the credits it bought are removed from your balance. If you dispute a payment with your bank or card issuer (a chargeback), your credit balance is set to zero while the dispute is open, and we may suspend the account.",
          ],
        },
        {
          number: "7.",
          heading: "Fair use and limits",
          body: [
            "To keep the Service fast and reliable for everyone, some actions are limited per hour. For example, file exports are currently limited to a few per hour (about five), and generations and regenerations have their own hourly limits. If you reach a limit, wait a little and try again. Nothing in the Service is unlimited.",
            "Download links for exported files are temporary. Download your files and keep your own copies.",
          ],
        },
        {
          number: "8.",
          heading: "Acceptable use",
          body: [
            "You must not use the Service to create or publish content that is illegal, sexual content involving minors, hateful or harassing, defamatory, fraudulent or deceptive, or that infringes someone else's copyright, trademark or privacy.",
            "You must not use the Service to impersonate a real person or brand, to pass off generated text as the work of a real author who did not write it, or to produce spam or mass low-quality content in breach of the rules of the stores where you publish.",
            "You must not try to break, overload or get around the Service's security, limits or billing, share your account to resell access, or use automated tools to access the Service except through the normal interface.",
          ],
        },
        {
          number: "9.",
          heading: "Your content and ownership",
          body: [
            "You keep the rights to what you bring to the Service (your ideas, notes and edits). Between you and us, you own the ebooks, covers and coloring pages you create with the Service, and we do not claim ownership of them.",
            "With a Pro plan you may use, publish and sell what you create commercially, on any store or website, without paying royalties to us.",
            "Content is generated by artificial intelligence. It can contain mistakes, and similar ideas can produce similar text or images for other users. You are responsible for reviewing what you publish, checking facts, and making sure it is lawful, does not infringe anyone's rights, and follows the rules of the stores where you sell it (some stores ask you to disclose AI-generated content).",
            "You give us permission to store, process and display your content only as needed to run the Service for you: to generate, save, show and export your books. We do not publish your books or sell them.",
          ],
        },
        {
          number: "10.",
          heading: "Deleting your account",
          body: [
            "You can delete your account from your account settings. If you have an active Pro plan that still renews, you need to cancel it first. Deleting your account closes it for good: you can no longer sign in, open your books or download your files, and if Pro was still running until the end of a cancelled month, it ends right away without a refund. Download anything you want to keep before deleting.",
            `To have the books and other data linked to your account erased from our database as well, email ${site.contactEmail}. Our Privacy Policy explains what we keep and why.`,
          ],
        },
        {
          number: "11.",
          heading: "Suspension and termination by us",
          body: [
            "We may suspend or close an account that breaks these Terms, that we reasonably believe is involved in fraud or abuse, or where the law requires it. Where it is reasonable, we will tell you why and give you a chance to fix the problem first.",
            "If we close the Service as a whole, we will give signed-in users reasonable notice by email so they can download their files.",
          ],
        },
        {
          number: "12.",
          heading: "No guarantee of results",
          body: [
            "We sell a tool to create books, not a promise of income. We do not guarantee that a book made with the Service will sell, earn any amount, rank in any store, or be accepted by any marketplace.",
            'The Service is provided "as is" and "as available". We work to keep it running and accurate, but we do not guarantee that it will always be available, error-free, or that generated content will be accurate or suitable for a particular purpose.',
          ],
        },
        {
          number: "13.",
          heading: "Limitation of liability",
          body: [
            "To the maximum extent the law allows, we are not liable for indirect or consequential losses, such as lost profits, lost sales or lost data, arising from your use of the Service.",
            "We are not responsible for third-party platforms you use with your files, such as online stores and marketplaces, or for their decisions about your books.",
            "Nothing in these Terms limits liability that cannot be limited by law, or your statutory rights as a consumer.",
          ],
        },
        {
          number: "14.",
          heading: "Your responsibility to us",
          body: "If someone makes a claim against us because of content you published or because you broke these Terms, you agree to cover the reasonable costs that result, to the extent the law allows.",
        },
        {
          number: "15.",
          heading: "General",
          body: [
            `Notices to us must be sent by email to ${site.contactEmail}. We send notices to the email address on your account.`,
            "These Terms are the whole agreement between you and us about the Service. If part of them is found invalid, the rest still applies. If we do not enforce a term right away, we can still enforce it later. You may not transfer your account or these Terms to someone else without our agreement.",
            "We are not responsible for delays or failures caused by events outside our reasonable control, such as outages at our hosting, payment or AI providers.",
          ],
        },
      ]}
    />
  );
}
