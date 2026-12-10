import { EmptyState } from "@/src/components/brand";
import { ButtonLink } from "@/src/components/ui";
import styles from "./author.module.css";

// Unknown id, or an author whose account was deactivated: the API answers 404 for both.
export default function AuthorNotFound() {
  return (
    <div className={styles.page}>
      <EmptyState
        scene="notFound"
        headingLevel={1}
        title="We can't find that author"
        description="The link may be wrong, or the account is no longer active."
        actions={<ButtonLink href="/stories" variant="primary">Browse stories</ButtonLink>}
      />
    </div>
  );
}
