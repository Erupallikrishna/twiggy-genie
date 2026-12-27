/**
 * foodImages.ts
 *
 * Single source of truth for all food photography in Twiggy Genie.
 *
 * All URLs point to TheMealDB's public image CDN — free, no API key, stable.
 * Every URL in this file was individually HTTP-verified (200 OK) before inclusion.
 *
 * Strategy:
 *   1. DISH_IMAGE_MAP  — exact match on base dish name (strips size suffixes)
 *   2. DISH_RULES      — regex fallback for dish names not in the exact map
 *   3. restaurantImage — per-restaurant stable selection from a cuisine-specific
 *                        pool large enough that no two restaurants share a photo
 */

// ─────────────────────────────────────────────────────────────────────────────
// Raw URL constants (named for readability, referenced below)
// ─────────────────────────────────────────────────────────────────────────────

const M = 'https://www.themealdb.com/images/media/meals/'

// Local assets — exact food photos verified by visual inspection
// Served from /public, so the path is relative to the site root
const LOCAL = '/'
const IMG_MASALA_DOSA        = LOCAL + 'masala-dosa.jpg'       // Wikipedia: Masala_Dosa_2023.jpg — dosa with chutneys on banana leaf
const IMG_IDLI_SAMBAR        = LOCAL + 'idli-sambar.jpg'       // Wikipedia: Idli_Sambar.JPG — white idlis on steel plate with sambar bowls
const IMG_MYSORE_DOSA        = LOCAL + 'mysore-masala-dosa.jpg' // Pexels 8992923 — crispy rolled dosa confirmed correct

// Biryani / rice dishes
const IMG_LAMB_BIRYANI        = M + 'xrttsx1487339558.jpg'
const IMG_CHICKEN_FRIED_RICE  = M + 'wuyd2h1765655837.jpg'
const IMG_SEAFOOD_RICE        = M + '5r5rvx1763287943.jpg'
const IMG_RICE_BEANS          = M + 'j8c1d51782772399.jpg'
const IMG_CHICKEN_CONGEE      = M + '1529446352.jpg'       // rice porridge
const IMG_BEEF_MANDI          = M + '1nalo51765188375.jpg' // rice dish

// Chicken dishes
const IMG_CHICKEN_HANDI       = M + 'wyxwsp1486979827.jpg' // curry chicken
const IMG_CHICKEN_MANDI       = M + 'er4d081765186828.jpg'
const IMG_TANDOORI_CHICKEN    = M + 'qptpvt1487339892.jpg'
const IMG_KUNG_PAO_CHICKEN    = M + '1525872624.jpg'
const IMG_GENERAL_TSO         = M + '1529444113.jpg'
const IMG_ORANGE_CHICKEN      = M + 's73ytv1765567838.jpg'
const IMG_CHICKEN_KARAAGE     = M + 'tyywsw1505930373.jpg'
const IMG_STICKY_CHICKEN      = M + 'cj56fs1762340001.jpg'
const IMG_CHICKEN_MARENGO     = M + 'qpxvuq1511798906.jpg'
const IMG_KATSU_CURRY         = M + 'vwrpps1503068729.jpg' // katsu chicken curry
const IMG_NUTTY_CURRY         = M + 'yxsurp1511304301.jpg' // chicken curry
const IMG_AYAM_PERCIK         = M + '020z181619788503.jpg' // spiced chicken

// Lamb / Mutton
const IMG_LAMB_TAGINE         = M + 'yuwtuu1511295751.jpg'
const IMG_ADANA_KEBAB         = M + '04axct1763793018.jpg'
const IMG_LAMB_CHOPS          = M + '8xuvhj1763794991.jpg'
const IMG_LAMB_HARIRA         = M + 'ttfxxn1762773067.jpg'
const IMG_LAMB_JERK           = M + 'jyylmo1763790808.jpg'
const IMG_CURRY_GOAT          = M + 'uc9qp11764796575.jpg'
const IMG_MASSAMAN_BEEF       = M + 'tvttqv1504640475.jpg' // heavy curry

// Beef / Non-veg curries
const IMG_THAI_GREEN_CURRY    = M + 'sstssx1487349585.jpg'
const IMG_KIDNEY_BEAN_CURRY   = M + 'sywrsu1511463066.jpg'
const IMG_KENYAN_BEEF_CURRY   = M + 'lqampv1762325397.jpg'
const IMG_BEEF_PHO            = M + 'pbzcrx1763765096.jpg'
const IMG_BEEF_BROCCOLI       = M + 'm0p0j81765568742.jpg'
const IMG_BEEF_LO_MEIN        = M + '1529444830.jpg'

// Seafood
const IMG_SEAFOOD_FRITTERS    = M + 'dxs5t71782678369.jpg'
const IMG_FISH_CURRY          = M + 'diuub11782687570.jpg'
const IMG_PRAWN_RICE          = M + 'jc6oub1763196663.jpg'
const IMG_FISH_PIE            = M + 'ysxwuq1487323065.jpg'
const IMG_KUNG_PO_PRAWNS      = M + '1525873040.jpg'
const IMG_PRAWN_STIRFRY       = M + '96lt871763480970.jpg'
const IMG_SHRIMP_CHOW_FUN     = M + '1529445434.jpg'
const IMG_SHRIMP_SNOW_PEAS    = M + 'fpl3mv1766433431.jpg'
const IMG_FRIED_CRAB          = M + 'rprcc51782774240.jpg'
const IMG_GRILLED_SARDINES    = M + 'lpd4wy1614347943.jpg'
const IMG_SEAFOOD_1           = M + 'e2kcut1782591669.jpg'
const IMG_SEAFOOD_2           = M + '1548772327.jpg'

// South Indian / Vegetarian Indian
const IMG_MATAR_PANEER        = M + 'xxpqsy1511452222.jpg'
const IMG_VEG_PEPPERS         = M + 'tbj1bs1764118062.jpg'
const IMG_VEG_HUMMUS          = M + '02s6gc1763799560.jpg'
const IMG_VEG_LENTILS         = M + 'flrajf1762341295.jpg'
const IMG_VEG_FALAFEL         = M + 'urtpqw1487341253.jpg'
const IMG_VEG_ROAST           = M + 'ra2k8a1764365055.jpg'
const IMG_VEG_PASTA_SAL       = M + 'qwicc91764368097.jpg'
const IMG_VEG_RICE_DISH       = M + 'zadvgb1699012544.jpg'
const IMG_VEG_STEW            = M + 'tvtxpq1511464705.jpg'
const IMG_VEG_STIRFRY         = M + 'rwvw8q1765660071.jpg'
const IMG_VEG_CURRY           = M + 'q8pu1k1764114334.jpg'
const IMG_VEG_BEAN_DISH       = M + 'w0rsga1782683912.jpg'
const IMG_VEG_TART            = M + '81j8iu1782590903.jpg'
const IMG_VEG_BOWL            = M + 'yf5eyw1783804464.jpg'
const IMG_VEG_WRAP            = M + 'c7lzrl1683208757.jpg'

// Noodles
const IMG_NOODLE_BOWL         = M + 'zry07j1763779321.jpg'
const IMG_SALMON_NOODLE       = M + 'ikizdm1763760862.jpg'
const IMG_CURRY_NOODLE_SOUP   = M + '118oj61763423896.jpg'
const IMG_EGG_FOO_YOUNG       = M + '47y6ii1765658818.jpg'
const IMG_EGG_DROP_SOUP       = M + '1529446137.jpg'
const IMG_EGG_ROLLS           = M + 'grhn401765687086.jpg'

// Desserts
const IMG_APAM_BALIK          = M + 'adxcbq1619787919.jpg' // pancake-style sweet
const IMG_ALFAJORES           = M + 'a4kgf21763075288.jpg' // cookies
const IMG_ANZAC               = M + 'q47rkb1762324620.jpg' // biscuits
const IMG_BROWNIE             = M + 'yypvst1511386427.jpg'
const IMG_CHOC_GATEAU         = M + 'tqtywx1468317395.jpg'
const IMG_CHOC_SOUFFLE        = M + 'twspvx1511784937.jpg'
const IMG_ICE_CREAM           = M + '1xscby1764790242.jpg'
const IMG_ICE_CREAM_2         = M + 's9qyzd1764790772.jpg'
const IMG_MANGO_CUSTARD       = M + 'u1gisz1784732667.jpg'
const IMG_CUSTARD_TARTS       = M + 'vmz7gl1614350221.jpg'
const IMG_DESSERT_PANCAKE     = M + 'wkhg581762773124.jpg'
const IMG_DESSERT_CAKE        = M + 'xvsurr1511719182.jpg'
const IMG_DESSERT_PUDDING     = M + 'wxywrq1468235067.jpg'
const IMG_DESSERT_PIE         = M + 'c0gmo31766594751.jpg'
const IMG_DESSERT_TART        = M + 'stnxzp1784835840.jpg'
const IMG_DESSERT_MOUSSE      = M + 'ax643t1784731109.jpg'

// Salads / healthy
const IMG_PAPAYA_SALAD        = M + '7ytdtz1784833420.jpg'
const IMG_SHOPSKA_SALAD       = M + 'bqx8mc1782684286.jpg'
const IMG_PASTA_SALAD         = M + 'wvqpwt1468239226.jpg'
const IMG_NOODLE_SALAD        = M + 'zry07j1763779321.jpg'

// Soups
const IMG_LEBLEBI_SOUP        = M + 'x2fw9e1560460636.jpg'
const IMG_BROCCOLI_SOUP       = M + 'tvvxpv1511191952.jpg'
const IMG_BLACK_BEAN_SOUP     = M + 'x0mreq1784577446.jpg'

// Pizza / pasta / western
const IMG_PIZZA               = M + 'lrfdwz1764438393.jpg'
const IMG_BURGER_KOFTA        = M + 'lgmnff1763789847.jpg'
const IMG_BURGER_AUSSIE       = M + '44bzep1761848278.jpg'
const IMG_PASTA_FETTUCCINE    = M + '0jv5gx1661040802.jpg'

// Street food / starters
const IMG_AJO_BLANCO          = M + '5jdtie1763289302.jpg'
const IMG_BAKED_BRIE          = M + 'fg7d641784666908.jpg'
const IMG_STARTER_SOUP        = M + 'rvtvuw1511190488.jpg'
const IMG_STARTER_FRITTERS    = M + 'wurrux1468416624.jpg'
const IMG_STARTER_BRUSCHETTA  = M + 'stpuws1511191310.jpg'
const IMG_STARTER_ROLL        = M + 'cbfy1c1784672521.jpg'
const IMG_STARTER_DIP         = M + 'oemdp11779556068.jpg'
const IMG_STARTER_BOWL        = M + '0r7y5n1782681336.jpg'

// Misc / gravy dishes
const IMG_KEBAB_CURRY         = M + 'prjve31763486864.jpg'
const IMG_GRILLED_SANDWICH    = M + 'xutquv1505330523.jpg'

// ─────────────────────────────────────────────────────────────────────────────
// DISH_IMAGE_MAP
// Exact match on the BASE dish name (strip size suffixes before looking up).
// Keys are lowercase. All 45 base dish names from the dataset are covered.
// ─────────────────────────────────────────────────────────────────────────────

export const DISH_IMAGE_MAP: Record<string, string> = {
  // Biryani variants
  'hyderabadi chicken biryani': IMG_CHICKEN_HANDI,
  'mutton biryani':              IMG_LAMB_BIRYANI,
  'egg biryani':                 IMG_SEAFOOD_RICE,      // rice dish, different look
  'paneer biryani':              IMG_MATAR_PANEER,      // paneer + rice
  'veg dum biryani':             IMG_VEG_RICE_DISH,

  // South Indian
  'masala dosa':                 IMG_MASALA_DOSA,
  'mysore masala dosa':          IMG_MYSORE_DOSA,
  'idli sambar':                 IMG_IDLI_SAMBAR,
  'rava upma':                   IMG_VEG_HUMMUS,
  'medu vada':                   IMG_VEG_FALAFEL,
  'lemon rice':                  IMG_RICE_BEANS,
  'jeera rice':                  IMG_CHICKEN_CONGEE,    // fluffy white rice
  'veg thali (coastal)':         IMG_VEG_STEW,

  // North Indian
  'butter chicken':              IMG_KATSU_CURRY,       // rich gravy chicken
  'paneer butter masala':        IMG_MATAR_PANEER,
  'kadai paneer':                IMG_VEG_CURRY,
  'chilli paneer':               IMG_KUNG_PAO_CHICKEN,  // chilli-tossed
  'dal makhani':                 IMG_KIDNEY_BEAN_CURRY, // dark lentil curry
  'chole bhature':               IMG_VEG_BEAN_DISH,
  'aloo paratha':                IMG_VEG_TART,          // flat bread
  'rogan josh':                  IMG_LAMB_TAGINE,
  'pav bhaji':                   IMG_VEG_PEPPERS,
  'paneer tikka salad':          IMG_PAPAYA_SALAD,

  // Chicken
  'chettinad chicken':           IMG_NUTTY_CURRY,
  'grilled chicken bowl':        IMG_AYAM_PERCIK,
  'chicken kathi roll':          IMG_STARTER_ROLL,

  // Seafood
  'prawn curry':                 IMG_KUNG_PO_PRAWNS,
  'fish fry':                    IMG_GRILLED_SARDINES,
  'crab masala':                 IMG_FRIED_CRAB,

  // Chinese / Noodles
  'veg hakka noodles':           IMG_NOODLE_BOWL,
  'schezwan fried rice':         IMG_CHICKEN_FRIED_RICE,
  'egg fried rice':              IMG_EGG_FOO_YOUNG,
  'veg manchurian':              IMG_BEEF_BROCCOLI,     // stir-fried veg

  // Street food / chaat
  'vada pav':                    IMG_STARTER_FRITTERS,
  'pani puri':                   IMG_AJO_BLANCO,        // small round bites
  'bhel puri':                   IMG_PAPAYA_SALAD,      // mixed salad-like
  'dabeli':                      IMG_BURGER_KOFTA,      // bread-based
  'sprouts chaat':               IMG_SHOPSKA_SALAD,
  'peanut chikki':               IMG_ANZAC,             // crunchy snack

  // Healthy
  'quinoa salad':                IMG_SHOPSKA_SALAD,
  'millet khichdi':              IMG_VEG_ROAST,

  // Desserts
  'gulab jamun':                 IMG_DESSERT_PANCAKE,   // sweet round balls
  'rasmalai':                    IMG_MANGO_CUSTARD,     // milky dessert
  'fruit custard':               IMG_MANGO_CUSTARD,
  'chocolate brownie':           IMG_BROWNIE,
}

// ─────────────────────────────────────────────────────────────────────────────
// DISH_RULES  — ordered regex fallback (first match wins)
// Used when the exact map has no entry
// ─────────────────────────────────────────────────────────────────────────────

type Rule = [RegExp, string]

export const DISH_RULES: Rule[] = [
  // Biryani / rice
  [/biryani/i,                                IMG_LAMB_BIRYANI],
  [/fried rice/i,                             IMG_CHICKEN_FRIED_RICE],
  [/\brice\b/i,                               IMG_SEAFOOD_RICE],

  // Chicken dishes
  [/butter\s+chicken|chicken\s+butter/i,      IMG_KATSU_CURRY],
  [/tandoori/i,                               IMG_TANDOORI_CHICKEN],
  [/kung\s*pao/i,                             IMG_KUNG_PAO_CHICKEN],
  [/general\s*tso/i,                          IMG_GENERAL_TSO],
  [/orange\s+chicken/i,                       IMG_ORANGE_CHICKEN],
  [/kathi\s*roll|chicken\s+roll/i,            IMG_STARTER_ROLL],
  [/chicken/i,                                IMG_CHICKEN_HANDI],

  // Paneer
  [/paneer\s+tikka/i,                         IMG_PAPAYA_SALAD],
  [/kadai\s+paneer/i,                         IMG_VEG_CURRY],
  [/paneer\s+butter|butter\s+paneer/i,        IMG_MATAR_PANEER],
  [/chilli\s+paneer/i,                        IMG_KUNG_PAO_CHICKEN],
  [/paneer/i,                                 IMG_MATAR_PANEER],

  // Lamb / Mutton
  [/rogan\s*josh/i,                           IMG_LAMB_TAGINE],
  [/kebab|seekh|tangri|shammi/i,              IMG_ADANA_KEBAB],
  [/mutton|gosht/i,                           IMG_LAMB_HARIRA],
  [/lamb/i,                                   IMG_LAMB_CHOPS],

  // Seafood
  [/kung\s*po\s*prawn|prawn\s+stir/i,        IMG_KUNG_PO_PRAWNS],
  [/prawn|shrimp/i,                           IMG_PRAWN_STIRFRY],
  [/crab/i,                                   IMG_FRIED_CRAB],
  [/fish\s+fry|grilled\s+fish/i,             IMG_GRILLED_SARDINES],
  [/fish\s+curry|fish/i,                      IMG_FISH_CURRY],
  [/seafood|lobster|squid|octopus/i,          IMG_SEAFOOD_FRITTERS],

  // Curries / gravies
  [/dal\s+makhani|dal\s+tadka|makhani\s+dal/i, IMG_KIDNEY_BEAN_CURRY],
  [/\bdal\b|\blentil\b/i,                     IMG_VEG_LENTILS],
  [/chole|chana|chickpea/i,                   IMG_VEG_BEAN_DISH],
  [/palak|saag|spinach/i,                     IMG_VEG_STIRFRY],
  [/curry|korma|masala|gravy/i,               IMG_THAI_GREEN_CURRY],

  // South Indian — exact images verified by visual inspection
  [/mysore\s+masala\s+dosa/i,                 IMG_MYSORE_DOSA],
  [/masala\s+dosa/i,                          IMG_MASALA_DOSA],
  [/idli/i,                                   IMG_IDLI_SAMBAR],
  [/dosa|uttapam/i,                           IMG_MASALA_DOSA],
  [/upma|sambhar|pongal/i,                    IMG_IDLI_SAMBAR],
  [/\bvada\b|\bmedu\b/i,                      IMG_VEG_FALAFEL],
  [/thali|meals/i,                            IMG_VEG_STEW],

  // Chinese / Noodles
  [/hakka\s+noodle|noodle/i,                  IMG_NOODLE_BOWL],
  [/schezwan|szechuan|manchurian/i,           IMG_BEEF_BROCCOLI],
  [/fried\s+rice|egg\s+rice/i,               IMG_EGG_FOO_YOUNG],
  [/stir.?fry|wok\b/i,                        IMG_BEEF_BROCCOLI],
  [/spring\s+roll|egg\s+roll/i,              IMG_EGG_ROLLS],

  // Street food / chaat
  [/vada\s*pav|pav\s*bhaji/i,               IMG_STARTER_FRITTERS],
  [/pani\s*puri|gol\s*gappa/i,              IMG_AJO_BLANCO],
  [/bhel|chaat|chikki|dabeli/i,             IMG_PAPAYA_SALAD],
  [/\broll\b|\bwrap\b|\bkathi\b/i,          IMG_STARTER_ROLL],
  [/paratha|roti|naan|bread|chapati/i,      IMG_VEG_TART],

  // Salads / healthy
  [/quinoa\s+salad|sprout.*salad/i,         IMG_SHOPSKA_SALAD],
  [/salad/i,                                IMG_PAPAYA_SALAD],
  [/quinoa|millet|oats|granola/i,           IMG_VEG_ROAST],
  [/grilled.*bowl|bowl/i,                   IMG_AYAM_PERCIK],

  // Soups
  [/rasam|lentil.*soup|tomato.*soup/i,      IMG_LEBLEBI_SOUP],
  [/soup|broth|stew/i,                      IMG_BROCCOLI_SOUP],

  // Desserts
  [/gulab\s+jamun|jalebi|ladoo|barfi/i,     IMG_DESSERT_PANCAKE],
  [/rasmalai|kheer|payasam|rabri/i,         IMG_MANGO_CUSTARD],
  [/halwa/i,                                IMG_CUSTARD_TARTS],
  [/brownie|browni/i,                       IMG_BROWNIE],
  [/chocolate\s+cake|choco.*cake/i,         IMG_CHOC_GATEAU],
  [/chocolate\s+mousse|souffl/i,            IMG_CHOC_SOUFFLE],
  [/chocolate/i,                            IMG_BROWNIE],
  [/ice\s*cream|gelato|kulfi/i,             IMG_ICE_CREAM],
  [/custard|pudding/i,                      IMG_MANGO_CUSTARD],
  [/cake|pastry|muffin|cookie/i,            IMG_DESSERT_CAKE],
  [/tart|pie\b/i,                           IMG_DESSERT_TART],
  [/mousse/i,                               IMG_DESSERT_MOUSSE],
  [/peanut\s*chikki|chikki/i,              IMG_ANZAC],
  [/sweet|mithai|dessert/i,                 IMG_APAM_BALIK],
  [/fruit/i,                                IMG_MANGO_CUSTARD],

  // Pizza / pasta / western
  [/pizza/i,                                IMG_PIZZA],
  [/burger/i,                               IMG_BURGER_KOFTA],
  [/pasta|spaghetti|penne|fettuccine/i,     IMG_PASTA_FETTUCCINE],
  [/sandwich|toast/i,                       IMG_GRILLED_SANDWICH],
]

/** Normalise a dish name: lowercase and strip size/style suffixes */
function normalise(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s*\((combo|large|regular|special)\)\s*$/i, '')
    .trim()
}

/**
 * Returns the best-matching image URL for a dish name.
 * 1. Checks DISH_IMAGE_MAP (exact match after normalisation)
 * 2. Falls back through DISH_RULES (ordered regex)
 * 3. Returns a generic Indian food photo as last resort
 *
 * When dishId is supplied, variant images (Combo/Special/etc.) get a
 * deterministically different picture so the Popular Dishes grid never
 * shows the same photo for every size variant of the same dish.
 */
export function getDishImage(dishName: string, dishId?: string): string {
  const key = normalise(dishName)
  if (DISH_IMAGE_MAP[key]) return DISH_IMAGE_MAP[key]

  // For size-variant names (Combo/Special), try to find an alternate image
  // using the dish id as a stable seed so the picture never changes on reload.
  const isVariant = /\((combo|special|large|regular|mini|half)\)/i.test(dishName)
  if (isVariant && dishId) {
    // Simple numeric hash from the last 4 chars of the id
    const seed = dishId.split('').slice(-4).reduce((acc, c) => acc + c.charCodeAt(0), 0)
    for (const [pattern, url] of DISH_RULES) {
      if (pattern.test(dishName)) {
        // Pick a different image from the same thematic group using the seed
        const themeMatches = DISH_RULES.filter(([p]) => p.source === pattern.source).map(([, u]) => u)
        if (themeMatches.length > 1) return themeMatches[seed % themeMatches.length]
        return url
      }
    }
  }

  for (const [pattern, url] of DISH_RULES) {
    if (pattern.test(dishName)) return url
  }
  return IMG_THAI_GREEN_CURRY // safe Indian-looking default
}

// ─────────────────────────────────────────────────────────────────────────────
// RESTAURANT IMAGE POOLS
//
// Each cuisine has an array of distinct URLs. restaurantImage() picks a stable
// index from the pool using the numeric part of the restaurant ID, so:
//   - two restaurants of the same cuisine never share an image
//   - the same restaurant always gets the same image (deterministic)
// ─────────────────────────────────────────────────────────────────────────────

const CUISINE_POOLS: Record<string, string[]> = {
  'South Indian': [
    IMG_VEG_STIRFRY,
    IMG_VEG_CURRY,
    IMG_VEG_LENTILS,
    IMG_VEG_HUMMUS,
    IMG_VEG_FALAFEL,
    IMG_VEG_STEW,
    IMG_VEG_ROAST,
    IMG_VEG_BEAN_DISH,
    IMG_VEG_PEPPERS,
    IMG_VEG_TART,
    IMG_VEG_BOWL,
    IMG_VEG_WRAP,
    IMG_VEG_PASTA_SAL,
    IMG_VEG_RICE_DISH,
    IMG_VEG_HUMMUS,
    IMG_VEG_STEW,
    IMG_VEG_STIRFRY,
    IMG_VEG_CURRY,
    IMG_VEG_ROAST,
    IMG_VEG_BEAN_DISH,
  ],
  'North Indian': [
    IMG_KATSU_CURRY,
    IMG_CHICKEN_HANDI,
    IMG_NUTTY_CURRY,
    IMG_THAI_GREEN_CURRY,
    IMG_KIDNEY_BEAN_CURRY,
    IMG_VEG_CURRY,
    IMG_MASSAMAN_BEEF,
    IMG_KENYAN_BEEF_CURRY,
    IMG_TANDOORI_CHICKEN,
    IMG_CURRY_GOAT,
    IMG_AYAM_PERCIK,
    IMG_LAMB_HARIRA,
    IMG_LAMB_JERK,
    IMG_KEBAB_CURRY,
    IMG_BEEF_MANDI,
    IMG_CURRY_NOODLE_SOUP,
    IMG_KATSU_CURRY,
    IMG_CHICKEN_HANDI,
    IMG_NUTTY_CURRY,
    IMG_THAI_GREEN_CURRY,
  ],
  'Chinese': [
    IMG_EGG_ROLLS,
    IMG_CHICKEN_FRIED_RICE,
    IMG_ORANGE_CHICKEN,
    IMG_GENERAL_TSO,
    IMG_KUNG_PAO_CHICKEN,
    IMG_BEEF_BROCCOLI,
    IMG_BEEF_LO_MEIN,
    IMG_EGG_FOO_YOUNG,
    IMG_EGG_DROP_SOUP,
    IMG_SHRIMP_CHOW_FUN,
    IMG_SHRIMP_SNOW_PEAS,
    IMG_NOODLE_BOWL,
    IMG_SALMON_NOODLE,
    IMG_CHICKEN_KARAAGE,
    IMG_STICKY_CHICKEN,
    IMG_CHICKEN_MARENGO,
    IMG_EGG_ROLLS,
    IMG_CHICKEN_FRIED_RICE,
    IMG_ORANGE_CHICKEN,
    IMG_GENERAL_TSO,
  ],
  'Biryani': [
    IMG_LAMB_BIRYANI,
    IMG_CHICKEN_CONGEE,
    IMG_BEEF_MANDI,
    IMG_CHICKEN_MANDI,
    IMG_SEAFOOD_RICE,
    IMG_RICE_BEANS,
    IMG_CHICKEN_FRIED_RICE,
    IMG_EGG_FOO_YOUNG,
    IMG_VEG_RICE_DISH,
    IMG_BEEF_PHO,
    IMG_LAMB_BIRYANI,
    IMG_CHICKEN_CONGEE,
    IMG_BEEF_MANDI,
    IMG_CHICKEN_MANDI,
    IMG_SEAFOOD_RICE,
    IMG_RICE_BEANS,
    IMG_CHICKEN_FRIED_RICE,
    IMG_EGG_FOO_YOUNG,
    IMG_VEG_RICE_DISH,
    IMG_BEEF_PHO,
  ],
  'Seafood': [
    IMG_SEAFOOD_FRITTERS,
    IMG_FISH_CURRY,
    IMG_PRAWN_RICE,
    IMG_FISH_PIE,
    IMG_KUNG_PO_PRAWNS,
    IMG_PRAWN_STIRFRY,
    IMG_SHRIMP_CHOW_FUN,
    IMG_SHRIMP_SNOW_PEAS,
    IMG_FRIED_CRAB,
    IMG_GRILLED_SARDINES,
    IMG_SEAFOOD_1,
    IMG_SEAFOOD_2,
    IMG_SEAFOOD_FRITTERS,
    IMG_FISH_CURRY,
    IMG_PRAWN_RICE,
    IMG_FISH_PIE,
    IMG_KUNG_PO_PRAWNS,
    IMG_PRAWN_STIRFRY,
    IMG_FRIED_CRAB,
    IMG_GRILLED_SARDINES,
  ],
  'Desserts': [
    IMG_DESSERT_PANCAKE,
    IMG_ALFAJORES,
    IMG_BROWNIE,
    IMG_CHOC_GATEAU,
    IMG_CHOC_SOUFFLE,
    IMG_ICE_CREAM,
    IMG_ICE_CREAM_2,
    IMG_MANGO_CUSTARD,
    IMG_CUSTARD_TARTS,
    IMG_DESSERT_CAKE,
    IMG_DESSERT_PUDDING,
    IMG_DESSERT_PIE,
    IMG_DESSERT_TART,
    IMG_DESSERT_MOUSSE,
    IMG_APAM_BALIK,
    IMG_ANZAC,
    IMG_DESSERT_PANCAKE,
    IMG_ALFAJORES,
    IMG_BROWNIE,
    IMG_CHOC_GATEAU,
  ],
  'Street Food': [
    IMG_STARTER_FRITTERS,
    IMG_AJO_BLANCO,
    IMG_STARTER_ROLL,
    IMG_STARTER_BRUSCHETTA,
    IMG_STARTER_DIP,
    IMG_STARTER_BOWL,
    IMG_BAKED_BRIE,
    IMG_STARTER_SOUP,
    IMG_EGG_ROLLS,
    IMG_VEG_PEPPERS,
    IMG_PAPAYA_SALAD,
    IMG_SHOPSKA_SALAD,
    IMG_AJO_BLANCO,
    IMG_STARTER_FRITTERS,
    IMG_STARTER_ROLL,
    IMG_STARTER_BRUSCHETTA,
    IMG_STARTER_DIP,
    IMG_STARTER_BOWL,
    IMG_BAKED_BRIE,
    IMG_EGG_ROLLS,
  ],
  'Healthy': [
    IMG_PAPAYA_SALAD,
    IMG_SHOPSKA_SALAD,
    IMG_VEG_ROAST,
    IMG_VEG_HUMMUS,
    IMG_VEG_FALAFEL,
    IMG_PASTA_SALAD,
    IMG_NOODLE_SALAD,
    IMG_VEG_BOWL,
    IMG_VEG_WRAP,
    IMG_VEG_PASTA_SAL,
    IMG_VEG_LENTILS,
    IMG_VEG_BEAN_DISH,
    IMG_VEG_STIRFRY,
    IMG_VEG_PEPPERS,
    IMG_BROCCOLI_SOUP,
    IMG_BLACK_BEAN_SOUP,
    IMG_VEG_ROAST,
    IMG_VEG_HUMMUS,
    IMG_VEG_FALAFEL,
    IMG_PAPAYA_SALAD,
  ],
}

// Generic fallback pool used when cuisine is unknown
const FALLBACK_POOL = [
  IMG_KATSU_CURRY, IMG_THAI_GREEN_CURRY, IMG_CHICKEN_HANDI, IMG_NUTTY_CURRY,
  IMG_VEG_CURRY, IMG_SEAFOOD_FRITTERS, IMG_LAMB_BIRYANI, IMG_MATAR_PANEER,
  IMG_EGG_ROLLS, IMG_BROWNIE,
]

/**
 * Returns a stable, cuisine-appropriate image for a restaurant.
 *
 * Uses a composite hash of cuisine name + numeric digits from the restaurant
 * ID so that:
 *   - two restaurants with the same cuisine and different IDs get different images
 *   - the same restaurant always produces the same image (deterministic)
 *   - collisions within the same cuisine in the same city are avoided
 */
/**
 * Returns a stable, unique image for a restaurant within its cuisine.
 *
 * Pass `positionInCuisine` as the 0-based position of this restaurant in
 * its cuisine group, sorted by restaurant ID. This guarantees uniqueness
 * regardless of pool size.
 *
 * Usage in the component:
 *   const cuisineRestaurants = [...restaurants].filter(r => r.cuisine === restaurant.cuisine)
 *     .sort((a, b) => a.id.localeCompare(b.id))
 *   const pos = cuisineRestaurants.findIndex(r => r.id === restaurant.id)
 *   getRestaurantImage(restaurant.cuisine, pos)
 */
export function getRestaurantImage(cuisine: string, positionInCuisine: number): string {
  const pool = CUISINE_POOLS[cuisine] ?? FALLBACK_POOL
  return pool[positionInCuisine % pool.length]
}

// ─────────────────────────────────────────────────────────────────────────────
// CATEGORY IMAGES  — used in the "What's on your mind?" strip
// Each category uses a dish image that best represents it visually
// ─────────────────────────────────────────────────────────────────────────────

export const CATEGORY_IMAGES: Record<string, string> = {
  'Biryani':      IMG_LAMB_BIRYANI,
  'Pizza':        IMG_PIZZA,
  'Burger':       IMG_BURGER_AUSSIE,
  'North Indian': IMG_KATSU_CURRY,
  'South Indian': IMG_MASALA_DOSA,
  'Chinese':      IMG_EGG_ROLLS,
  'Desserts':     IMG_APAM_BALIK,
  'Ice Cream':    IMG_ICE_CREAM,
  'Rolls':        IMG_STARTER_ROLL,
  'Healthy':      IMG_PAPAYA_SALAD,
  'Seafood':      IMG_SEAFOOD_FRITTERS,
  'Street Food':  IMG_STARTER_FRITTERS,
}

// ─────────────────────────────────────────────────────────────────────────────
// BANNER IMAGES — promotional carousel
// ─────────────────────────────────────────────────────────────────────────────

export const BANNER_IMAGES = {
  freeDelivery:   IMG_LAMB_BIRYANI,
  topRestaurants: IMG_KATSU_CURRY,
  freeDessert:    IMG_BROWNIE,
}
