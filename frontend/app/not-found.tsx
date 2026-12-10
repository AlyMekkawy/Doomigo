import type { Metadata } from "next";
import { EmptyState } from "@/src/components/brand";
import { ButtonLink } from "@/src/components/ui";
import { NotFoundShell } from "./NotFoundShell";
import styles from "./not-found.module.css";

export const metadata: Metadata = { title: "Page not found | Doomigo" };

// TODO(human): write the final "coming soon" title and description.
const title = "This page isn't here";
const description = "Head back home and pick another route.";

/** Root not-found sits outside the (consumer) group, so it brings its own shell (with the real session). */
export default function NotFound() {
  return (
    <NotFoundShell>
      <EmptyState
        scene="notFound"
        headingLevel={1}
        className={styles.state}
        title={title}
        description={description}
        actions={<ButtonLink href="/" variant="primary">Back to home</ButtonLink>}
      />
    </NotFoundShell>
  );
}
