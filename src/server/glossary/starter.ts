/**
 * The built-in starter glossary: common biblical names, books and church terms
 * in Romanian, English, Norwegian (Bokmål) and Russian, as the usual Bibles
 * spell them (Cornilescu, the English Standard Version / KJV tradition, Bibel
 * 2011, the Russian Synodal). The team adds it with one button and then edits
 * or deletes whatever its own church says differently; it is never added
 * without being asked.
 */
export interface StarterEntry {
  readonly forms: Readonly<Record<string, string>>;
  readonly note?: string;
}

const e = (ro: string, en: string, nb: string, ru: string, note?: string): StarterEntry => ({ forms: { ro, en, nb, ru }, ...(note !== undefined ? { note } : {}) });

export const STARTER_GLOSSARY: readonly StarterEntry[] = [
  // God and Christ
  e('Duhul Sfânt', 'the Holy Spirit', 'Den Hellige Ånd', 'Святой Дух'),
  e('Domnul Isus Hristos', 'the Lord Jesus Christ', 'Herren Jesus Kristus', 'Господь Иисус Христос'),
  e('Mântuitorul', 'the Saviour', 'Frelseren', 'Спаситель'),
  e('Tatăl ceresc', 'the heavenly Father', 'den himmelske Far', 'Небесный Отец'),
  e('Fiul lui Dumnezeu', 'the Son of God', 'Guds Sønn', 'Сын Божий'),
  e('Fiul omului', 'the Son of Man', 'Menneskesønnen', 'Сын Человеческий'),
  e('Mielul lui Dumnezeu', 'the Lamb of God', 'Guds lam', 'Агнец Божий'),
  e('Cuvântul lui Dumnezeu', 'the Word of God', 'Guds ord', 'Слово Божье'),
  e('Împărăția lui Dumnezeu', 'the Kingdom of God', 'Guds rike', 'Царство Божье'),
  // Faith
  e('mântuire', 'salvation', 'frelse', 'спасение'),
  e('har', 'grace', 'nåde', 'благодать'),
  e('neprihănire', 'righteousness', 'rettferdighet', 'праведность'),
  e('pocăință', 'repentance', 'omvendelse', 'покаяние'),
  e('sfințire', 'sanctification', 'helliggjørelse', 'освящение'),
  e('slavă', 'glory', 'herlighet', 'слава'),
  e('binecuvântare', 'blessing', 'velsignelse', 'благословение'),
  e('ucenic', 'disciple', 'disippel', 'ученик'),
  e('crucea', 'the cross', 'korset', 'крест'),
  e('învierea', 'the resurrection', 'oppstandelsen', 'воскресение'),
  // Church life
  e('Cina Domnului', "the Lord's Supper", 'nattverden', 'Вечеря Господня'),
  e('Sfânta Cină', 'Holy Communion', 'nattverden', 'Святая Вечеря'),
  e('botez', 'baptism', 'dåp', 'крещение'),
  e('Rugăciunea Domnească', "the Lord's Prayer", 'Fadervår', 'молитва «Отче наш»'),
  e('predică', 'sermon', 'preken', 'проповедь'),
  e('laudă și închinare', 'praise and worship', 'lovsang og tilbedelse', 'хвала и поклонение'),
  e('frați și surori', 'brothers and sisters', 'brødre og søstre', 'братья и сёстры', 'how the congregation is addressed'),
  e('biserica', 'the church', 'menigheten', 'церковь', 'the congregation, not the building'),
  e('păstor', 'pastor', 'pastor', 'пастор', 'the church’s minister'),
  e('Amin', 'Amen', 'Amen', 'Аминь'),
  e('Aleluia', 'Hallelujah', 'Halleluja', 'Аллилуйя'),
  // Feasts
  e('Paștele', 'Easter', 'påske', 'Пасха'),
  e('Rusaliile', 'Pentecost', 'pinse', 'Пятидесятница'),
  e('Crăciunul', 'Christmas', 'jul', 'Рождество'),
  // Scripture
  e('Sfânta Scriptură', 'Holy Scripture', 'Den hellige skrift', 'Священное Писание'),
  e('Vechiul Testament', 'the Old Testament', 'Det gamle testamente', 'Ветхий Завет'),
  e('Noul Testament', 'the New Testament', 'Det nye testamente', 'Новый Завет'),
  e('Evanghelia', 'the Gospel', 'evangeliet', 'Евангелие'),
  e('Geneza', 'Genesis', 'Første Mosebok', 'Бытие'),
  e('Psalmii', 'the Psalms', 'Salmenes bok', 'Псалтирь'),
  e('Isaia', 'Isaiah', 'Jesaja', 'Исаия'),
  e('Ieremia', 'Jeremiah', 'Jeremia', 'Иеремия'),
  e('Faptele Apostolilor', 'Acts', 'Apostlenes gjerninger', 'Деяния апостолов'),
  e('Apocalipsa', 'Revelation', 'Johannes’ åpenbaring', 'Откровение'),
  // People and places
  e('Moise', 'Moses', 'Moses', 'Моисей'),
  e('Ilie', 'Elijah', 'Elia', 'Илия'),
  e('Ioan Botezătorul', 'John the Baptist', 'døperen Johannes', 'Иоанн Креститель'),
  e('apostolul Pavel', 'the apostle Paul', 'apostelen Paulus', 'апостол Павел'),
  e('Petru', 'Peter', 'Peter', 'Пётр'),
  e('Matei', 'Matthew', 'Matteus', 'Матфей'),
  e('Golgota', 'Golgotha', 'Golgata', 'Голгофа'),
];
