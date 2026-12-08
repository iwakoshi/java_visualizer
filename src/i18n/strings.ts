import type { Localized } from './types';

export const UI_STRINGS = {
  'lane.traditional': { pt: 'Framework tradicional (reflection em runtime)', en: 'Traditional framework (runtime reflection)' },
  'lane.quarkus-jvm': { pt: 'Quarkus (modo JVM)', en: 'Quarkus (JVM mode)' },
  'lane.native': { pt: 'Quarkus native (GraalVM AOT)', en: 'Quarkus native (GraalVM AOT)' },
  'disclaimer.illustrative': { pt: 'valores ilustrativos, não benchmark', en: 'illustrative values, not a benchmark' },
  'model.version': { pt: 'modelo: JDK 25', en: 'model: JDK 25' },
  'block.source': { pt: 'Código-fonte', en: 'Source code' },
  'block.javac': { pt: 'javac', en: 'javac' },
  'block.classloading': { pt: 'Carga de classes', en: 'Class loading' },
  'block.memory': { pt: 'Memória', en: 'Memory' },
  'block.engine': { pt: 'Motor de execução', en: 'Execution engine' },
  'block.cpu': { pt: 'CPU', en: 'CPU' },
  'block.augmentation': { pt: 'Augmentation (Quarkus)', en: 'Augmentation (Quarkus)' },
  'block.native-image': { pt: 'native-image (GraalVM)', en: 'native-image (GraalVM)' },
  'ctrl.run': { pt: 'Executar', en: 'Run' },
  'ctrl.pause': { pt: 'Pausar', en: 'Pause' },
  'ctrl.step': { pt: 'Passo', en: 'Step' },
  'ctrl.reset': { pt: 'Reiniciar', en: 'Reset' },
  'ctrl.speed': { pt: 'Velocidade', en: 'Speed' },
  'ctrl.share': { pt: 'Compartilhar', en: 'Share' },
  'ctrl.view': { pt: 'Visão', en: 'View' },
  'mode.map': { pt: 'Mapa', en: 'Map' },
  'mode.compare': { pt: 'Comparar', en: 'Compare' },
  'movedToBuild.title': { pt: 'Movido para o build', en: 'Moved to build time' },
} as const satisfies Record<string, Localized>;

export type UiKey = keyof typeof UI_STRINGS;
