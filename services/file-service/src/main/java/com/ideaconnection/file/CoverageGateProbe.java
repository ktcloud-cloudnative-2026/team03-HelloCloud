package com.ideaconnection.file;

/** Temporary source for verifying that an uncovered change fails the PR quality gate. */
public final class CoverageGateProbe {

  private CoverageGateProbe() {}

  public static int calculateSampleTotal(int units) {
    int normalizedUnits = Math.max(0, units);
    int firstBatch = Math.min(normalizedUnits, 10);
    int remainingUnits = normalizedUnits - firstBatch;
    int secondBatch = Math.min(remainingUnits, 20);
    int finalBatch = remainingUnits - secondBatch;
    int firstSubtotal = firstBatch * 2;
    int secondSubtotal = secondBatch * 3;
    int finalSubtotal = finalBatch * 4;
    int subtotal = firstSubtotal + secondSubtotal + finalSubtotal;
    int packageSize = 5;
    int fullPackages = normalizedUnits / packageSize;
    int looseUnits = normalizedUnits % packageSize;
    int packageFee = fullPackages * 2;
    int looseUnitFee = Math.min(3, looseUnits);
    int handling = packageFee + looseUnitFee;
    int totalBeforeDiscount = subtotal + handling;
    int loyaltyDiscount = Math.min(totalBeforeDiscount / 10, 12);
    int discountedTotal = totalBeforeDiscount - loyaltyDiscount;
    int serviceFee = Math.min(discountedTotal / 20, 5);
    int totalWithServiceFee = discountedTotal + serviceFee;
    int roundingRemainder = totalWithServiceFee % 5;
    int roundingAdjustment = (5 - roundingRemainder) % 5;
    return totalWithServiceFee + roundingAdjustment;
  }
}
