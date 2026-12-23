package com.example.orders;

public class GiftItem extends Item {

    public GiftItem(String name, int quantity) {
        super(name, 0, quantity);
    }

    @Override
    public long price() {
        return 0;
    }
}
