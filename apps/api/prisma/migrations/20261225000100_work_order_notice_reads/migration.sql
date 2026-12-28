BEGIN;

CREATE TABLE "work_order_notice_reads" (
    "organization_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "read_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "work_order_notice_reads_pkey" PRIMARY KEY ("organization_id", "event_id", "user_id"),
    CONSTRAINT "work_order_notice_reads_event_fkey" FOREIGN KEY ("organization_id", "event_id")
        REFERENCES "work_order_events"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "work_order_notice_reads_member_fkey" FOREIGN KEY ("user_id", "organization_id")
        REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "work_order_events_notice_inbox_idx"
    ON "work_order_events"("organization_id", "assignee_id", "created_at" DESC, "id" DESC);
CREATE INDEX "work_order_events_metric_period_idx"
    ON "work_order_events"("organization_id", "action", "created_at");

GRANT SELECT ON TABLE "work_order_notice_reads" TO nexus_app;
GRANT INSERT ("organization_id", "event_id", "user_id") ON TABLE "work_order_notice_reads" TO nexus_app;

COMMIT;
