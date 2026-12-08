package com.example.orders;

public class DiscountedItem extends Item {

    int discountPercent;

    public DiscountedItem(String name, long unitPriceCents, int quantity, int discountPercent) {
        super(name, unitPriceCents, quantity);
        this.discountPercent = discountPercent;
    }

    @Override
    public long price() {
        long full = super.price();
        return full - full * discountPercent / 100;
    }
}
