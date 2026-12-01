import { Skeleton, SkeletonGroup, SkeletonText } from "@/src/components/ui";
import styles from "./settings.module.css";

/** C-17 · Loading: the page's shape (title, then three section cards), announced once. */
export default function Loading() {
  return (
    <div className={styles.page}>
      <SkeletonGroup label="Loading your settings" className={styles.loading}>
        <Skeleton width="40%" height={36} radius="sm" />
        {[3, 3, 1].map((fields, i) => (
          <div key={i} className={styles.loadingCard}>
            <Skeleton width="30%" height={22} />
            <SkeletonText lines={1} />
            {Array.from({ length: fields }, (_, f) => (
              <Skeleton key={f} width="100%" height={48} radius="md" />
            ))}
          </div>
        ))}
      </SkeletonGroup>
    </div>
  );
}
