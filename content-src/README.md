# content-src — conteúdo real do cenário `orders`

Projeto Java/Quarkus de verdade cujo código, bytecode e artefatos gerados alimentam
o visualizador. O app web **nunca roda Java**: ele só lê os JSONs commitados em
`src/scenarios/orders/generated/`.

| Módulo | O que é |
| --- | --- |
| `processor/` | `@GenerateAccessors` + `AccessorsProcessor` (annotation processor que gera `<Nome>Accessors`) |
| `orders-app/` | App Quarkus 3.x (`quarkus-arc`): `Order`, `Item` (`@GenerateAccessors`), `DiscountedItem`, `GiftItem` (o 3º tipo de item), `OrderService` (`@ApplicationScoped` + `@Inject`), `PriceCalculator.total(Order)` (método quente) |
| `warmup-driver/` | `main` sem Quarkus que chama `OrderService.process` em laço; na 2ª metade usa `DiscountedItem` e torna polimórfico o call site `item.price()` |
| `scripts/extract.mjs` | Build + extração dos JSONs |

## Pré-requisitos

- JDK 25 (`java`, `javap`, `jar` no `PATH`)
- Maven ≥ 3.9 (com asdf, `.tool-versions` fixa `maven 4.0.0-rc-5`)
- Node 22+
- Internet na 1ª vez (dependências do Maven Central). Não é preciso GraalVM: a pista native é descritiva.

## Regenerar (comando único, da raiz do repositório)

```sh
node content-src/scripts/extract.mjs
```

O script roda `mvn clean package -DskipTests` em `content-src/`, depois escreve:

| Arquivo | Origem |
| --- | --- |
| `sources.json` | os 5 `.java` de `orders-app/src/main/java` (`SourceFile[]`) |
| `bytecode.json` | `javap -c -l -p` das 5 classes; `line` de cada instrução vem da `LineNumberTable` (`MethodBytecode[]`) |
| `ap-rounds.json` | rodadas do `javac -XprintRounds` (lidas do log do Maven) + fontes em `target/generated-sources/annotations` (`ApRound[]`) |
| `augmentation.json` | classes de `target/quarkus-app/quarkus/generated-bytecode.jar`, classificadas pelo nome (`_Bean` → `di`, `_ClientProxy` → `proxy`, `Config` → `config`, resto → `other`); `javap -c` resumido de 3 delas (`GeneratedArtifact[]`) |
| `jit-order.json` | `-XX:+PrintCompilation` do `warmup-driver` por 10 s, só métodos do cenário — apenas para validar a ordem do cenário, não é usado em runtime |
| `gift-item.json` | o `.java` e o `javap -c -l -p` de `GiftItem`, à parte (`{ sources, bytecode }`); só entra no cenário com 3 tipos de item |

`jit-order.json` muda a cada execução (tempos reais da máquina); os outros só mudam
quando o código Java, o JDK ou a versão do Quarkus mudam.

## Antes de publicar

**Revisar com o autor antes de publicar**: o código e os JSONs aparecem para alunos.
Confira o diff de `src/scenarios/orders/generated/` e se o código continua didático.
