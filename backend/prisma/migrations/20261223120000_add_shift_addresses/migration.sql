ALTER TABLE "WorkShift"
  ADD COLUMN "startAddress" TEXT,
  ADD COLUMN "startAddressSource" TEXT,
  ADD COLUMN "startAddressRetrievedAt" TIMESTAMP(3),
  ADD COLUMN "endAddress" TEXT,
  ADD COLUMN "endAddressSource" TEXT,
  ADD COLUMN "endAddressRetrievedAt" TIMESTAMP(3);
