/**
 * The few lines the listener app must be able to say before it has reached the
 * server (which is where every other string comes from): no connection, no
 * such church, try again. They are compiled into the client, in the four
 * listener languages; a test keeps them identical to the catalog's `error.*`
 * strings so the two never drift.
 */
export type StartupLine = 'noConnection' | 'noChurch' | 'noAddress' | 'other' | 'retry';

export const STARTUP_LINES: Record<string, Record<StartupLine, string>> = {
  en: {
    noConnection: 'No internet connection. It tries again by itself.',
    noChurch: 'There is no church at this address. Check the address or scan the code again.',
    noAddress: "Scan the church's QR code, or open the link the church gave you.",
    other: 'Something went wrong. It tries again by itself.',
    retry: 'Try again',
  },
  ro: {
    noConnection: 'Nu există conexiune la internet. Se încearcă din nou, singur.',
    noChurch: 'Nu există nicio biserică la această adresă. Verifică adresa sau scanează din nou codul.',
    noAddress: 'Scanează codul QR al bisericii sau deschide linkul primit de la biserică.',
    other: 'Ceva nu a mers. Se încearcă din nou, singur.',
    retry: 'Încearcă din nou',
  },
  nb: {
    noConnection: 'Ingen internettforbindelse. Den prøver igjen av seg selv.',
    noChurch: 'Det finnes ingen menighet på denne adressen. Sjekk adressen eller skann koden på nytt.',
    noAddress: 'Skann menighetens QR-kode, eller åpne lenken du fikk fra menigheten.',
    other: 'Noe gikk galt. Den prøver igjen av seg selv.',
    retry: 'Prøv igjen',
  },
  ru: {
    noConnection: 'Нет подключения к интернету. Попытка повторится сама.',
    noChurch: 'По этому адресу нет церкви. Проверьте адрес или отсканируйте код ещё раз.',
    noAddress: 'Отсканируйте QR-код церкви или откройте ссылку, которую дала церковь.',
    other: 'Что-то пошло не так. Попытка повторится сама.',
    retry: 'Повторить',
  },
};
