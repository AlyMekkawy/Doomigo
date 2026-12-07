import { EmptyState } from "@/src/components/brand";
import { ButtonLink } from "@/src/components/ui";
import styles from "./story.module.css";

// Unknown id, a draft, a hidden story or one whose author left: the API answers 404 for all of them.
export default function StoryNotFound() {
  return (
    <div className={styles.page}>
      <EmptyState
        scene="notFound"
        headingLevel={1}
        title="We can't find that story"
        description="It may have been deleted or unpublished by its author. Browse the other stories instead."
        actions={<ButtonLink href="/stories" variant="primary">Browse stories</ButtonLink>}
      />
    </div>
  );
}
