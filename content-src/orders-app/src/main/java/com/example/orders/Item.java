package com.example.orders;

import com.example.accessors.GenerateAccessors;

@GenerateAccessors
public class Item {

    String name;
    long unitPriceCents;
    int quantity;

    public Item(String name, long unitPriceCents, int quantity) {
        this.name = name;
        this.unitPriceCents = unitPriceCents;
        this.quantity = quantity;
    }

    public long price() {
        return unitPriceCents * quantity;
    }
}
