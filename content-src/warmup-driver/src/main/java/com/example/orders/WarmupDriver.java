package com.example.orders;

/**
 * Chama OrderService.process em laço, sem Quarkus, para ver o JIT trabalhar:
 *
 *   java -XX:+PrintCompilation -cp warmup-driver/target/classes:orders-app/target/classes \
 *        com.example.orders.WarmupDriver 10000
 *
 * Na 1ª metade só existem Item: a chamada item.price() em PriceCalculator.total
 * é monomórfica e o C2 a inlina. Na 2ª metade aparece DiscountedItem: a JVM
 * carrega a classe nova, a suposição cai e o código compilado é descartado
 * ("made not entrant"), voltando ao interpretador até recompilar.
 */
public class WarmupDriver {

    public static void main(String[] args) {
        long runMs = args.length > 0 ? Long.parseLong(args[0]) : 10_000;
        long discountsFromMs = runMs / 2;

        OrderService service = new OrderService();
        service.calculator = new PriceCalculator(); // o que o @Inject faria no Quarkus

        long start = System.nanoTime();
        long checksum = 0;
        for (int i = 0; ; i++) {
            long elapsedMs = (System.nanoTime() - start) / 1_000_000;
            if (elapsedMs >= runMs) {
                break;
            }
            Order order = new Order()
                    .add(new Item("caneta", 250, 1 + i % 3))
                    .add(new Item("caderno", 1200, 1));
            if (elapsedMs >= discountsFromMs) {
                Discounts.addTo(order, i);
            }
            checksum += service.process(order);
        }
        System.out.println("checksum=" + checksum);
    }

    /** Classe separada: a JVM só carrega DiscountedItem quando esta classe é usada pela 1ª vez. */
    static class Discounts {
        static void addTo(Order order, int i) {
            order.add(new DiscountedItem("mochila", 9900, 1, 10 + i % 20));
        }
    }
}
