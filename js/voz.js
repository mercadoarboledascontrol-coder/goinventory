/**
 * GoInventory · voz.js
 * Lee en voz alta con la voz del propio teléfono (no usa internet de la app ni graba nada).
 * Solo habla si la persona lo activó en "Voz y colores".
 */
const Voz = (() => {
  const motor = 'speechSynthesis' in window ? window.speechSynthesis : null;
  const voces = () => (motor ? motor.getVoices() : []);
  const espanol = () => voces().find((v) => /^es[-_]MX/i.test(v.lang)) || voces().find((v) => /^es/i.test(v.lang));
  if (motor) motor.getVoices(); // algunos navegadores las cargan hasta que se piden

  function callar() {
    if (motor) motor.cancel();
  }

  function leer(texto) {
    if (!motor || !Preferencias.ver('voz')) return;
    callar();
    const frase = new SpeechSynthesisUtterance(texto);
    const voz = espanol();
    frase.lang = voz ? voz.lang : 'es-MX';
    if (voz) frase.voice = voz;
    motor.speak(frase);
  }

  /** false si se sabe que este teléfono no puede leer en español. */
  const disponible = () => !!motor && (voces().length === 0 || !!espanol());

  return { leer, callar, disponible };
})();
