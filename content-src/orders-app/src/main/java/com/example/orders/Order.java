package com.example.orders;

import java.util.ArrayList;
import java.util.List;

public class Order {

    private final List<Item> items = new ArrayList<>();

    public Order add(Item item) {
        items.add(item);
        return this;
    }

    public List<Item> items() {
        return items;
    }
}
