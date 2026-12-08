package com.example.orders;

import io.quarkus.runtime.Startup;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

@Startup
@ApplicationScoped
public class OrderService {

    @Inject
    PriceCalculator calculator;

    public long process(Order order) {
        return calculator.total(order);
    }
}
