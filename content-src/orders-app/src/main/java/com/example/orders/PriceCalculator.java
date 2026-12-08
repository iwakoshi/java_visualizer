package com.example.orders;

import jakarta.enterprise.context.ApplicationScoped;

@ApplicationScoped
public class PriceCalculator {

    public long total(Order order) {
        long sum = 0;
        for (Item item : order.items()) {
            sum += item.price();
        }
        return sum;
    }
}
