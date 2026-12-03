-- Plans carry no trial of their own (the only trial is at signup): the column
-- was written by the admin form and read by nothing.
ALTER TABLE "plans" DROP COLUMN "trial_days";
