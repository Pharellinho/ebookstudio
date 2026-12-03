import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { UseCasePage, type UseCaseContent } from "@/components/use-case-page";

export const metadata: Metadata = pageMetadata({
  title: "Course Companion Ebooks and Workbooks With AI",
  description:
    "Turn your curriculum into a companion ebook and workbook: one chapter per lesson, an action step for each, print-ready exports. First book free.",
  path: "/for-course-creators",
});

const content: UseCaseContent = {
  eyebrow: "For course creators",
  title: "Give students something they can hold, print and finish",
  intro:
    "Video-only courses lose people in module three. A written companion gives students a way back in, and gives you a second asset to sell or bundle.",
  problems: [
    {
      title: "Completion stalls in the middle",
      body: "A companion book lets students skim, re-read and catch up without rewatching an hour of video. Every chapter closes on the action for that lesson.",
    },
    {
      title: "Writing the workbook never happens",
      body: "Exercises, prompts and reflection questions are the part everyone plans and nobody writes. The workbook format closes every module with an exercise, ready to print.",
    },
    {
      title: "The companion drifts from the course",
      body: "Describe your modules in the brief and the outline is built from them. You review it before a single chapter is written, and every chapter is then written from its line in that outline.",
    },
  ],
  outcomes: [
    "One chapter per lesson or module, matched to your curriculum",
    "An action step at the end of each chapter",
    "A workbook students can print and work through",
    "A bonus asset for your order bump or upsell",
    "Exports in PDF, EPUB and DOCX with Pro",
  ],
  recommendedFormats: ["course-companion", "interactive-workbook"],
};

export default function ForCourseCreatorsPage() {
  return <UseCasePage content={content} />;
}
