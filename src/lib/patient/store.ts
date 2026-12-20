import "server-only";

/**
 * Patient request store shim.
 *
 * Emergency requests now live in the shared dispatch store so the patient page
 * and the driver portal read the same record. The exports below keep their old
 * names for existing callers.
 */

export { getRequestRecord, listRequestRecords } from "@/lib/dispatch/store";
