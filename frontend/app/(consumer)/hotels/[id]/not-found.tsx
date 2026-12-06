import { EmptyState } from "@/src/components/brand";
import { ButtonLink } from "@/src/components/ui";
import styles from "./hotel.module.css";

/** C-05 · Unknown, malformed or deactivated hotel (404). Compact: no Wingo on A5. */
export default function HotelNotFound() {
  return (
    <div className={styles.page}>
      <EmptyState
        compact
        icon="hotel"
        headingLevel={1}
        title="This hotel isn't available"
        description="It may have been removed, or it isn't taking bookings right now."
        actions={<ButtonLink href="/hotels" variant="primary">Find other hotels</ButtonLink>}
      />
    </div>
  );
}
