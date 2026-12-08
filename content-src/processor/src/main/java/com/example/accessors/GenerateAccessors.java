package com.example.accessors;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Pede ao javac (via annotation processor) uma classe {@code <Nome>Accessors}
 * com getters/setters estáticos para os campos da classe anotada.
 * Só existe em tempo de compilação: não chega ao .class.
 */
@Retention(RetentionPolicy.SOURCE)
@Target(ElementType.TYPE)
public @interface GenerateAccessors {
}
