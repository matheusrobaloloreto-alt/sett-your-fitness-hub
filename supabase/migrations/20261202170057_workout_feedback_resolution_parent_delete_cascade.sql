-- Preserve the established explicit parent-deletion contract:
-- students -> workout_feedback -> origins / resolutions. No grants or history DML.
-- Direct resolution deletes remain unavailable to application roles.
alter table public.workout_feedback_resolutions
  drop constraint workout_feedback_resolutions_feedback_id_fkey,
  add constraint workout_feedback_resolutions_feedback_id_fkey
    foreign key (feedback_id) references public.workout_feedback(id) on delete cascade;
