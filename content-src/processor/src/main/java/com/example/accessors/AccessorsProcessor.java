package com.example.accessors;

import java.io.IOException;
import java.io.Writer;
import java.util.Set;

import javax.annotation.processing.AbstractProcessor;
import javax.annotation.processing.RoundEnvironment;
import javax.annotation.processing.SupportedAnnotationTypes;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.PackageElement;
import javax.lang.model.element.TypeElement;
import javax.lang.model.element.VariableElement;
import javax.tools.Diagnostic;

/**
 * Roda dentro do javac. Para cada classe com @GenerateAccessors escreve um
 * novo arquivo-fonte {@code <Nome>Accessors.java}; o javac então faz outra
 * rodada para compilar o que foi gerado.
 */
@SupportedAnnotationTypes("com.example.accessors.GenerateAccessors")
public class AccessorsProcessor extends AbstractProcessor {

    @Override
    public SourceVersion getSupportedSourceVersion() {
        return SourceVersion.latestSupported();
    }

    @Override
    public boolean process(Set<? extends TypeElement> annotations, RoundEnvironment round) {
        for (Element element : round.getElementsAnnotatedWith(GenerateAccessors.class)) {
            if (element.getKind() != ElementKind.CLASS) {
                processingEnv.getMessager().printMessage(Diagnostic.Kind.ERROR,
                        "@GenerateAccessors só vale para classes", element);
                continue;
            }
            try {
                writeAccessors((TypeElement) element);
            } catch (IOException e) {
                processingEnv.getMessager().printMessage(Diagnostic.Kind.ERROR, e.toString(), element);
            }
        }
        return true;
    }

    private void writeAccessors(TypeElement type) throws IOException {
        String pkg = ((PackageElement) type.getEnclosingElement()).getQualifiedName().toString();
        String target = type.getSimpleName().toString();
        String name = target + "Accessors";

        StringBuilder src = new StringBuilder();
        src.append("// Gerado por AccessorsProcessor a partir de @GenerateAccessors. Não edite.\n");
        src.append("package ").append(pkg).append(";\n\n");
        src.append("public final class ").append(name).append(" {\n\n");
        src.append("    private ").append(name).append("() {\n    }\n");

        for (Element member : type.getEnclosedElements()) {
            if (member.getKind() != ElementKind.FIELD || member.getModifiers().contains(Modifier.STATIC)) {
                continue;
            }
            VariableElement field = (VariableElement) member;
            String fieldName = field.getSimpleName().toString();
            String fieldType = field.asType().toString();
            String suffix = Character.toUpperCase(fieldName.charAt(0)) + fieldName.substring(1);

            src.append("\n    public static ").append(fieldType).append(" get").append(suffix)
               .append("(").append(target).append(" target) {\n")
               .append("        return target.").append(fieldName).append(";\n    }\n");
            if (!field.getModifiers().contains(Modifier.FINAL)) {
                src.append("\n    public static void set").append(suffix)
                   .append("(").append(target).append(" target, ").append(fieldType).append(" value) {\n")
                   .append("        target.").append(fieldName).append(" = value;\n    }\n");
            }
        }
        src.append("}\n");

        try (Writer out = processingEnv.getFiler().createSourceFile(pkg + "." + name, type).openWriter()) {
            out.write(src.toString());
        }
    }
}
