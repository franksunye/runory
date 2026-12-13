import { batch, queryOne, runWithDatabaseTransaction, type BatchStatement } from "./db";
import { TABLES } from "./contracts";
import { triggerPushForCommand, type PushHookContext } from "./push-hooks";

export const transactionalPushCommands = new Set([
  "work_order.create_visit", "visit.cancel", "form_submission.return", "work_item.return", "approval.decide",
  "work_item.complete", "assignment.assign", "assignment.reassign", "schedule.reschedule", "schedule.cancel",
]);

// Business writes, recipient lookup and outbox creation share one transaction.
// The provider is only contacted by the separate queue consumer.
export async function commitWithPush(statements: BatchStatement[], context: PushHookContext) {
  await runWithDatabaseTransaction(async () => {
    await batch(statements);
    let ids = context.result?.workItemIds;
    if (context.commandType === "form_submission.return") {
      const task = await queryOne<{ work_item_id: string | null }>(
        `SELECT work_item_id FROM ${TABLES.formSubmissions} WHERE workspace_id = ? AND id = ?`,
        [context.workspaceId, context.aggregateId],
      );
      ids = task?.work_item_id ? [task.work_item_id] : [];
    }
    const result = await triggerPushForCommand({ ...context, result: { ...context.result, workItemIds: ids } });
    if (result.errors.length) throw new Error("Unable to queue the notification for this change.");
    if (Array.isArray(ids) && ["work_item.complete", "approval.decide"].includes(context.commandType)) {
      for (const id of ids) {
        const review = await triggerPushForCommand({
          workspaceId: context.workspaceId, commandType: "approval.ready", aggregateId: id,
        });
        if (review.errors.length) throw new Error("Unable to queue the review notification.");
      }
    }
  });
}


export function commitNewReview(statements: BatchStatement[], workspaceId: string, reviewId: string) {
  return commitWithPush(statements, { workspaceId, commandType: "approval.ready", aggregateId: reviewId });
}
