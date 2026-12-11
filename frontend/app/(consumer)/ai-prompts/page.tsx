import type { Metadata } from "next";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { EmptyState } from "@/src/components/brand";
import { parseAiPrompts, type PromptEntry } from "@/src/features/ai-prompts/parse";
import { AiPrompts } from "./AiPrompts";
import styles from "./ai-prompts.module.css";

export const metadata: Metadata = { title: "AI prompts | Doomigo" };

/**
 * Where the team logged its AI prompts: the repository's AI_PROMPTS.txt, read when the page is built
 * (static, docs/RENDERING.md). In development it is read on each request, so edits show on reload.
 */
export default async function AiPromptsPage() {
  let entries: PromptEntry[] | null = null;
  try {
    entries = parseAiPrompts(await readFile(path.join(process.cwd(), "..", "AI_PROMPTS.txt"), "utf8"));
  } catch {
    // The file sits next to the frontend folder in the repository; a deploy of only the frontend has none.
  }
  if (!entries?.length) {
    return (
      <div className={styles.page}>
        <EmptyState icon="file" headingLevel={1} title="No AI prompts to show" description="AI_PROMPTS.txt wasn't found next to the frontend folder, or it has no entries." />
      </div>
    );
  }
  return <AiPrompts entries={entries} />;
}
