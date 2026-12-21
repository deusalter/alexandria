/*!
 * ALEXANDRIA — graph.js. A deterministic knowledge-graph generator grown around the real corpus.
 * Classic script; load after corpus.js (or load corpus.all.js, which already contains this file).
 *
 *   var g = ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 });
 *   g.nodes     [{ id, index, label, type, cluster, weight, year, provenance, ref, degree, x, y }]
 *   g.edges     [{ source, target, kind, weight, provenance, confidence }]      source/target are node indices
 *   g.clusters  [{ id, index, name, motif, size, keywords, x, y, r }]
 *   g.types, g.edgeKinds, g.provenances, g.stats
 *   var t = ALEXANDRIA.graphToTyped(g);                                         flat typed arrays for WebGL / workers
 *
 * Every work, passage, anchor-text block, annotation, chapter, character, memory entry, motif, hypothesis and
 * discovery in the corpus is a real node (node.ref = its corpus id) with its real edges. The rest is synthetic
 * expansion in the same idiom, so the graph can be asked for at any size from 500 to 12,000 nodes.
 * Same { nodes, seed } in, same graph out.
 */
(function (root) {
  'use strict';
  var A = root.ALEXANDRIA || (root.ALEXANDRIA = {});

  var TYPES = ['work', 'author', 'passage', 'note', 'memory', 'scene', 'character', 'motif', 'hypothesis', 'discovery'];
  var EDGE_KINDS = ['contains', 'wrote', 'annotates', 'echoes', 'cites', 'recalls', 'drafts', 'inferred', 'bridges'];
  var PROVENANCES = ['book', 'human', 'claude', 'codex', 'antigravity'];
  var AGENTS = ['claude', 'codex', 'antigravity'];
  var AGENT_NAME = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var TODAY = { y: 2026, m: 12, d: 14 };

  // Clusters, largest first. [motif key, display name, keywords]. Names are replaced by the corpus motif names when present.
  var CLUSTERS = [
    ['whiteness', 'Whiteness', ['bone-white', 'the white whale', 'milk and marble', 'white paper', 'the colourless all-colour', 'shroud linen', 'whitewash', 'the white steed']],
    ['salt', 'Salt', ['brine', 'rock salt', 'the salt pans', 'salt cod', 'a pillar of salt', 'the open pan', 'salt-marsh light', 'bittern']],
    ['doubt', 'Doubt', ['position doubtful', 'existence doubtful', 'a query in pencil', 'reported 1864', 'approximate position', 'the grades of not knowing', 'a single bearing', 'honest doubt']],
    ['memory-art', 'The art of memory', ['the memory palace', 'loci and images', 'the wax tablet', 'involuntary memory', 'the belly of the mind', 'a room for each thing', 'Simonides', 'knowing by heart']],
    ['blank', 'The blank', ['the unprinted margin', 'an empty rectangle', 'the blank page', 'white on the chart', 'an unfilled column', 'the unvisited interior', 'the silence after a question', 'terra incognita']],
    ['archive', 'The archive', ['the accession register', 'a box of letters', 'the catalogue card', 'thirty-eight field books', 'the date stamp', 'the finding aid', 'the dead-letter drawer', 'provenance']],
    ['lighthouse', 'The lighthouse', ['the unlit tower', 'the keeper’s log', 'the lamp room', 'the lens in its crates', 'oil and wick', 'the monthly return', 'Skerryvore', 'the night watch']],
    ['names', 'Names', ['the name book', 'authorities for spelling', 'a haaf-name', 'the unnamed rock', 'what the fishermen call it', 'naked nominations', 'a name on a chart', 'christening']],
    ['datum', 'Datum', ['the bench mark', 'mean sea level', 'chart datum', 'the level book', 'the first place of all', 'low water springs', 'the tide pole', 'closing error']],
    ['forgetting', 'Forgetting', ['Lethe', 'the lost noun', 'the person from Porlock', 'the word for losing words', 'what the labels say', 'a gap in the register', 'oblivion’s poppy', 'anomia']],
    ['sounding', 'Sounding', ['the lead line', 'no bottom', 'fathoms', 'a line of soundings', 'what the lead brings up', 'off soundings', 'the deep-sea lead', 'tallow and shell']],
    ['wreck', 'Wreck', ['the Agnes Rae', 'nine names', 'the lee shore', 'the spectator ashore', 'flotsam', 'the drowned', 'the lifeboat', 'wrack']],
    ['footnote', 'The footnote', ['the asterisk', 'the cellar of the text', 'the marginal gloss', 'see note', 'the annotator’s wish', 'a second voice below', 'ibid.', 'the commentary']],
    ['surveying', 'Surveying', ['the fair sheet', 'triangulation', 'the theodolite', 'hachures', 'a pecked line', 'the station pointer', 'the base line', 'elephants for want of towns']],
    ['tide', 'Tide', ['the tide table', 'slack water', 'springs and neaps', 'the ebb', 'the tide-predicting machine', 'the strand', 'the flood', 'high-water mark']],
    ['islands', 'Islands', ['Trosay', 'the skerry', 'the landing place', 'St Kilda', 'an island on one report', 'the Flannans', 'the outlier', 'the crossing']],
    ['fathers', 'Fathers', ['his field books', 'the level and staff', 'his sevens', 'the Board-meeting voice', 'his pencil', 'the funeral', 'what he ticked', 'the father’s map']],
    ['mothers', 'Mothers', ['her register', 'Galician', 'the cupboards', 'her hair', 'the recipe', 'Muros', 'the care home', 'her handwriting']],
    ['fog', 'Fog', ['the fog signal', 'white-out', 'haar', 'a day with no horizon', 'the gun at intervals', 'the Ganzfeld', 'cloud on the ridge', 'blind navigation']],
    ['theuth', 'Theuth', ['the invention of letters', 'a reminder and not a memory', 'the written word that cannot answer', 'Thamus', 'the orphaned text', 'dictation', 'speech and writing', 'the pharmakon']],
    ['preservation', 'Preservation', ['the urn', 'embalming', 'pickling', 'the conservator’s bench', 'Japanese tissue', 'mummy', 'what the peat keeps', 'foxing']],
    ['ruin', 'Ruin', ['the collapsed roof', 'a sunk street', 'the flash', 'the tilted pub', 'foundations', 'the timber frame', 'the jacked house', 'a gatepost under water']],
    ['circle', 'The circle', ['the neat line', 'the horizon', 'circumference', 'the compass rose', 'the closed traverse', 'a round of levels', 'the eye’s first circle', 'the ring']],
    ['snow', 'Snow', ['the plateau', 'snow-blindness', 'the cornice', 'drift', 'the cairn', 'Cairngorm', 'the polar journey', 'the bandage']],
    ['signal', 'Signal', ['the character of a light', 'fixed and flashing', 'the interval', 'the code flag', 'Morse', 'one stroke in three', 'the dark period', 'semaphore']],
    ['palimpsest', 'Palimpsest', ['the pasted correction', 'the old coast showing through', 'erasure', 'the scraped vellum', 'overwriting', 'the cancelled chart', 'pentimento', 'the second hand']],
    ['dark-wood', 'The dark wood', ['the dark wood', 'the lost path', 'midway', 'the selva oscura', 'the leopard', 'where the sun is silent', 'the guide', 'the hill']],
    ['threshold', 'Threshold', ['the doorstep', 'the shoreline', 'the loft hatch', 'the gangway', 'low-water mark', 'the border of the sheet', 'the lintel', 'the ferry']],
  ];
  // Where a motif goes when it is not itself a cluster (or its cluster is beyond the count asked for).
  var FALLBACK = {
    unmapped: 'blank', 'map-lie': 'surveying', subsidence: 'datum', keeper: 'lighthouse', gloss: 'footnote',
    'sea-names': 'names', namelessness: 'names', drowning: 'wreck', light: 'signal', silence: 'blank',
    fog: 'blank', theuth: 'memory-art', preservation: 'salt', ruin: 'datum', circle: 'blank', snow: 'whiteness',
    signal: 'lighthouse', palimpsest: 'footnote', 'dark-wood': 'forgetting', threshold: 'tide',
  };

  // Books she has read around the library: Author|Title|year|form|cluster. Form: n novel, p poem, e prose, d drama, s sectioned.
  var SHELF = [
    'Herman Melville|Bartleby, the Scrivener|1853|e|blank', 'Herman Melville|White-Jacket|1850|n|whiteness', 'Herman Melville|The Confidence-Man|1857|n|doubt',
    'Herman Melville|Pierre; or, The Ambiguities|1852|n|doubt', 'Herman Melville|Redburn|1849|n|fathers', 'Herman Melville|Typee|1846|n|islands',
    'Herman Melville|Omoo|1847|n|islands', 'Herman Melville|Mardi|1849|n|blank', 'Herman Melville|Clarel|1876|p|doubt', 'Herman Melville|Benito Cereno|1855|e|fog',
    'Johann Wolfgang von Goethe|Theory of Colours|1810|s|whiteness', 'Isaac Newton|Opticks|1704|s|whiteness', 'Wilkie Collins|The Woman in White|1860|n|whiteness',
    'Kazimir Malevich|The Non-Objective World|1927|e|whiteness', 'Wassily Kandinsky|Concerning the Spiritual in Art|1911|e|whiteness',
    'Ludwig Wittgenstein|Remarks on Colour|1977|s|whiteness', 'Josef Albers|Interaction of Color|1963|e|whiteness', 'Jun’ichirō Tanizaki|In Praise of Shadows|1933|e|whiteness',
    'Stéphane Mallarmé|Un coup de dés jamais n’abolira le hasard|1897|p|blank', 'Laurence Sterne|Tristram Shandy|1759|n|blank', 'John Cage|Silence|1961|e|blank',
    'Maurice Blanchot|The Writing of the Disaster|1980|e|blank', 'Georges Perec|A Void|1969|n|blank', 'Mungo Park|Travels in the Interior Districts of Africa|1799|e|blank',
    'James Cook|A Voyage Towards the South Pole|1777|e|blank', 'Antonio Pigafetta|The First Voyage Round the World|1525|e|blank', 'Richard Hakluyt|The Principal Navigations|1589|e|blank',
    'Yasunari Kawabata|Snow Country|1948|n|snow', 'Orhan Pamuk|Snow|2002|n|snow', 'Adalbert Stifter|Rock Crystal|1845|e|snow', 'Thomas Mann|The Magic Mountain|1924|n|snow',
    'Peter Høeg|Miss Smilla’s Feeling for Snow|1992|n|snow', 'Fridtjof Nansen|Farthest North|1897|e|snow', 'Ernest Shackleton|South|1919|e|snow',
    'Roald Amundsen|The South Pole|1912|e|snow', 'Jules Verne|The Adventures of Captain Hatteras|1866|n|snow', 'James Joyce|Dubliners|1914|e|snow',
    'René Descartes|Meditations on First Philosophy|1641|s|doubt', 'Sextus Empiricus|Outlines of Pyrrhonism|200|s|doubt', 'David Hume|An Enquiry Concerning Human Understanding|1748|s|doubt',
    'Ludwig Wittgenstein|On Certainty|1969|s|doubt', 'Søren Kierkegaard|Fear and Trembling|1843|e|doubt', 'Francis Bacon|Novum Organum|1620|s|doubt',
    'Nicholas of Cusa|On Learned Ignorance|1440|s|doubt', 'Desiderius Erasmus|The Praise of Folly|1511|e|doubt', 'Sir Thomas Browne|Pseudodoxia Epidemica|1646|s|doubt',
    'Karl Popper|The Logic of Scientific Discovery|1934|e|doubt', 'William James|The Will to Believe|1897|e|doubt', 'Alfred Tennyson|In Memoriam A.H.H.|1850|p|doubt',
    'Ralph Waldo Emerson|Representative Men|1850|e|doubt',
    'Pierre Laszlo|Salt: Grain of Life|2001|e|salt', 'Georgius Agricola|De re metallica|1556|s|salt', 'Albert F. Calvert|Salt in Cheshire|1915|e|salt',
    'Plutarch|Moralia|100|s|salt', 'Primo Levi|The Periodic Table|1975|e|salt', 'Elizabeth David|Salt, Spices and Aromatics in the English Kitchen|1970|e|salt',
    'Hannah Glasse|The Art of Cookery Made Plain and Easy|1747|e|preservation', 'Isabella Beeton|The Book of Household Management|1861|e|preservation',
    'Herodotus|The Histories|-430|s|preservation', 'Sir Thomas Browne|Christian Morals|1716|s|preservation', 'John Evelyn|Sylva|1664|e|preservation',
    'Alexander Ross Clarke|Account of the Principal Triangulation|1858|e|surveying', 'William Roy|An Account of the Measurement of a Base on Hounslow Heath|1785|e|datum',
    'K. L. Wallwork|Subsidence in the Mid-Cheshire Industrial Area|1956|e|datum', 'Dava Sobel|Longitude|1995|e|datum', 'Ken Alder|The Measure of All Things|2002|e|datum',
    'Daniel Defoe|A Tour thro’ the Whole Island of Great Britain|1724|e|surveying', 'Rachel Hewitt|Map of a Nation|2010|e|surveying', 'Simon Winchester|The Map That Changed the World|2001|e|surveying',
    'John Noble Wilford|The Mapmakers|1981|e|surveying', 'Mark Monmonier|How to Lie with Maps|1991|e|surveying', 'Denis Wood|The Power of Maps|1992|e|surveying',
    'Murdoch Mackenzie|A Treatise of Maritim Surveying|1774|e|surveying', 'Jorge Luis Borges|Dreamtigers|1960|e|surveying', 'Alfred Korzybski|Science and Sanity|1933|e|surveying',
    'Alexander Dalrymple|Essay on Nautical Surveying|1771|e|sounding', 'Edward Belcher|A Treatise on Nautical Surveying|1835|e|sounding', 'G. S. Ritchie|The Admiralty Chart|1967|e|sounding',
    'Matthew Fontaine Maury|The Physical Geography of the Sea|1855|e|sounding', 'C. Wyville Thomson|The Depths of the Sea|1873|e|sounding', 'Joseph Conrad|The Mirror of the Sea|1906|e|sounding',
    'Jules Verne|Twenty Thousand Leagues Under the Sea|1870|n|sounding',
    'George Howard Darwin|The Tides and Kindred Phenomena in the Solar System|1898|e|tide', 'Bede|The Reckoning of Time|725|s|tide', 'Hugh Aldersey-Williams|Tide|2016|e|tide',
    'Rachel Carson|The Edge of the Sea|1955|e|tide', 'Rachel Carson|Under the Sea-Wind|1941|e|tide', 'Jonathan White|Tides|2017|e|tide', 'Virginia Woolf|The Waves|1931|n|tide',
    'Italo Calvino|Mr Palomar|1983|e|tide', 'Anonymous|The Seafarer|975|p|tide',
    'Cicero|De Oratore|-55|s|memory-art', 'Quintilian|Institutio Oratoria|95|s|memory-art', 'Thomas De Quincey|Confessions of an English Opium-Eater|1821|e|memory-art',
    'Giordano Bruno|De umbris idearum|1582|s|memory-art', 'Jonathan D. Spence|The Memory Palace of Matteo Ricci|1984|e|memory-art', 'Paolo Rossi|Logic and the Art of Memory|1960|e|memory-art',
    'Aristotle|On Memory and Reminiscence|-350|s|memory-art', 'Plato|Theaetetus|-369|s|memory-art', 'Henri Bergson|Matter and Memory|1896|e|memory-art',
    'Marcel Proust|Time Regained|1927|n|memory-art', 'Vladimir Nabokov|Speak, Memory|1951|e|memory-art', 'W. G. Sebald|Vertigo|1990|n|memory-art',
    'William Wordsworth|The Prelude|1850|p|memory-art', 'Dante Alighieri|Vita Nuova|1294|s|memory-art',
    'Plato|Meno|-385|s|forgetting', 'Sigmund Freud|The Psychopathology of Everyday Life|1901|e|forgetting', 'Friedrich Nietzsche|On the Use and Abuse of History for Life|1874|e|forgetting',
    'Paul Ricoeur|Memory, History, Forgetting|2000|e|forgetting', 'Oliver Sacks|The Man Who Mistook His Wife for a Hat|1985|e|forgetting', 'John Bayley|Iris: A Memoir of Iris Murdoch|1998|e|forgetting',
    'W. G. Sebald|The Emigrants|1992|n|forgetting', 'Georges Perec|W, or the Memory of Childhood|1975|n|forgetting', 'Samuel Taylor Coleridge|Christabel; Kubla Khan; The Pains of Sleep|1816|p|forgetting',
    'Walter J. Ong|Orality and Literacy|1982|e|theuth', 'Eric A. Havelock|Preface to Plato|1963|e|theuth', 'Jacques Derrida|Dissemination|1972|e|theuth',
    'Marshall McLuhan|The Gutenberg Galaxy|1962|e|theuth', 'Ivan Illich|In the Vineyard of the Text|1993|e|theuth', 'Jack Goody|The Domestication of the Savage Mind|1977|e|theuth',
    'Albert B. Lord|The Singer of Tales|1960|e|theuth',
    'Alan Stevenson|Account of the Skerryvore Lighthouse|1848|e|lighthouse', 'Robert Stevenson|An Account of the Bell Rock Light-House|1824|e|lighthouse',
    'John Smeaton|A Narrative of the Building of the Edystone Lighthouse|1791|e|lighthouse', 'R. W. Munro|Scottish Lighthouses|1979|e|lighthouse',
    'Jeanette Winterson|Lighthousekeeping|2004|n|lighthouse', 'Jules Verne|The Lighthouse at the End of the World|1905|n|lighthouse', 'Joseph Conrad|Nostromo|1904|n|lighthouse',
    'Michael Faraday|The Chemical History of a Candle|1861|e|lighthouse',
    'Augustin Fresnel|Mémoire sur un nouveau système d’éclairage des phares|1822|e|signal', 'Thomas Stevenson|Lighthouse Illumination|1859|e|signal',
    'Theresa Levitt|A Short Bright Flash|2013|e|signal', 'Claude E. Shannon|A Mathematical Theory of Communication|1948|e|signal',
    'Plato|Cratylus|-360|s|names', 'W. J. Watson|The History of the Celtic Place-Names of Scotland|1926|e|names', 'Jakob Jakobsen|An Etymological Dictionary of the Norn Language in Shetland|1928|e|names',
    'Alexander Carmichael|Carmina Gadelica|1900|p|names', 'Brian Friel|Translations|1980|d|names', 'Saul Kripke|Naming and Necessity|1980|e|names',
    'J. G. Frazer|The Golden Bough|1890|e|names', 'Ursula K. Le Guin|A Wizard of Earthsea|1968|n|names', 'Keith H. Basso|Wisdom Sits in Places|1996|e|names',
    'Samuel Beckett|The Unnamable|1953|n|names', 'John Stuart Mill|A System of Logic|1843|s|names', 'Lewis Carroll|Through the Looking-Glass|1871|n|names',
    'Marcel Proust|Within a Budding Grove|1919|n|names', 'Virginia Woolf|Jacob’s Room|1922|n|names',
    'Jacques Derrida|Archive Fever|1995|e|archive', 'Arlette Farge|The Allure of the Archives|1989|e|archive', 'Michel Foucault|The Archaeology of Knowledge|1969|e|archive',
    'Carolyn Steedman|Dust|2001|e|archive', 'Samuel Pepys|The Diary of Samuel Pepys|1660|e|archive', 'James Boswell|The Life of Samuel Johnson|1791|e|archive',
    'Gustave Flaubert|Bouvard and Pécuchet|1881|n|archive', 'Umberto Eco|The Name of the Rose|1980|n|archive', 'Alberto Manguel|A History of Reading|1996|e|archive',
    'Alberto Manguel|The Library at Night|2006|e|archive', 'Luciano Canfora|The Vanished Library|1987|e|archive', 'Georges Perec|Life: A User’s Manual|1978|n|archive',
    'Annie Ernaux|The Years|2008|e|archive', 'Samuel Beckett|Krapp’s Last Tape|1958|d|archive',
    'Pierre Bayle|Historical and Critical Dictionary|1697|s|footnote', 'Edward Gibbon|The History of the Decline and Fall of the Roman Empire|1776|e|footnote',
    'Alexander Pope|The Dunciad Variorum|1729|p|footnote', 'Jonathan Swift|A Tale of a Tub|1704|e|footnote', 'T. S. Eliot|The Waste Land|1922|p|footnote',
    'David Foster Wallace|Infinite Jest|1996|n|footnote', 'Nicholson Baker|The Mezzanine|1988|n|footnote', 'Gérard Genette|Paratexts|1987|e|footnote',
    'Desiderius Erasmus|Adages|1500|s|footnote',
    'Thomas De Quincey|Suspiria de Profundis|1845|e|palimpsest', 'Sigmund Freud|A Note upon the “Mystic Writing-Pad”|1925|e|palimpsest', 'Reviel Netz and William Noel|The Archimedes Codex|2007|e|palimpsest',
    'Sarah Dillon|The Palimpsest|2007|e|palimpsest', 'H.D.|Palimpsest|1926|n|palimpsest', 'Thomas Carlyle|On History|1830|e|palimpsest', 'Italo Calvino|If on a winter’s night a traveler|1979|n|palimpsest',
    'William Falconer|The Shipwreck|1762|p|wreck', 'Daniel Defoe|The Storm|1704|e|wreck', 'William Shakespeare|Pericles|1608|d|wreck', 'William Shakespeare|Twelfth Night|1602|d|wreck',
    'Stephen Crane|The Open Boat|1897|e|wreck', 'Joseph Conrad|Lord Jim|1900|n|wreck', 'Joseph Conrad|Typhoon|1902|n|wreck', 'Hans Blumenberg|Shipwreck with Spectator|1979|e|wreck',
    'William Golding|Pincher Martin|1956|n|wreck', 'John Milton|Lycidas|1638|p|wreck', 'Stevie Smith|Not Waving but Drowning|1957|p|wreck', 'J. M. Synge|Riders to the Sea|1904|d|wreck',
    'Robert Louis Stevenson|Kidnapped|1886|n|wreck', 'Robert Louis Stevenson|The Merry Men|1882|e|wreck', 'Charles Dickens|David Copperfield|1850|n|wreck', 'Charles Dickens|Our Mutual Friend|1865|n|wreck',
    'Daniel Defoe|Robinson Crusoe|1719|n|islands', 'Robert Louis Stevenson|Treasure Island|1883|n|islands', 'Robert Louis Stevenson|In the South Seas|1896|e|islands',
    'Martin Martin|A Description of the Western Islands of Scotland|1703|e|islands', 'Samuel Johnson|A Journey to the Western Islands of Scotland|1775|e|islands',
    'James Boswell|The Journal of a Tour to the Hebrides|1785|e|islands', 'J. M. Synge|The Aran Islands|1907|e|islands', 'George Mackay Brown|Greenvoe|1972|n|islands',
    'George Mackay Brown|An Orkney Tapestry|1969|e|islands', 'Iain Crichton Smith|Consider the Lilies|1968|n|islands', 'Sorley MacLean|Dàin do Eimhir|1943|p|islands',
    'Adam Nicolson|Sea Room|2001|e|islands', 'Judith Schalansky|Atlas of Remote Islands|2009|e|islands', 'Thomas More|Utopia|1516|s|islands', 'Francis Bacon|New Atlantis|1627|e|islands',
    'H. G. Wells|The Island of Doctor Moreau|1896|n|islands', 'Tove Jansson|The Summer Book|1972|n|islands', 'Jonathan Swift|Gulliver’s Travels|1726|n|islands',
    'Jules Verne|The Mysterious Island|1875|n|islands', 'Henry Stommel|Lost Islands|1984|e|islands',
    'Charles Dickens|Bleak House|1853|n|fog', 'Charles Dickens|Great Expectations|1861|n|fog', 'Anonymous|The Cloud of Unknowing|1375|s|fog', 'Pseudo-Dionysius|The Mystical Theology|500|s|fog',
    'John Ruskin|Modern Painters|1843|e|fog', 'John Ruskin|The Storm-Cloud of the Nineteenth Century|1884|e|fog', 'Luke Howard|Essay on the Modifications of Clouds|1803|e|fog',
    'Alexander Buchan|A Handy Book of Meteorology|1867|e|fog', 'Robert Louis Stevenson|Edinburgh: Picturesque Notes|1878|e|fog',
    'Edmund Gosse|Father and Son|1907|e|fathers', 'Ivan Turgenev|Fathers and Sons|1862|n|fathers', 'Franz Kafka|Letter to His Father|1919|e|fathers', 'Homer|The Iliad|-750|p|fathers',
    'Virgil|The Aeneid|-19|p|fathers', 'J. R. Ackerley|My Father and Myself|1968|e|fathers', 'Paul Auster|The Invention of Solitude|1982|e|fathers', 'Philip Roth|Patrimony|1991|e|fathers',
    'Seamus Heaney|Death of a Naturalist|1966|p|fathers', 'Samuel Butler|The Way of All Flesh|1903|n|fathers', 'William Shakespeare|King Lear|1606|d|fathers', 'William Shakespeare|Hamlet|1603|d|fathers',
    'Charles Dickens|Dombey and Son|1848|n|fathers',
    'Annie Ernaux|I Remain in Darkness|1997|e|mothers', 'Roland Barthes|Mourning Diary|2009|e|mothers', 'Roland Barthes|Camera Lucida|1980|e|mothers', 'Peter Handke|A Sorrow Beyond Dreams|1972|e|mothers',
    'Simone de Beauvoir|A Very Easy Death|1964|e|mothers', 'Rosalía de Castro|Cantares gallegos|1863|p|mothers', 'Rosalía de Castro|Follas novas|1880|p|mothers',
    'Virginia Woolf|Moments of Being|1976|e|mothers', 'Colette|My Mother’s House|1922|e|mothers', 'Tillie Olsen|Tell Me a Riddle|1961|e|mothers',
    'Sir Thomas Browne|The Garden of Cyrus|1658|s|circle', 'Euclid|Elements|-300|s|circle', 'Giordano Bruno|On the Infinite Universe and Worlds|1584|s|circle', 'Ralph Waldo Emerson|Nature|1836|e|circle',
    'Friedrich Nietzsche|Thus Spoke Zarathustra|1883|s|circle', 'W. B. Yeats|A Vision|1925|e|circle', 'Georges Poulet|The Metamorphoses of the Circle|1961|e|circle', 'Boethius|The Consolation of Philosophy|524|s|circle',
    'C. F. Volney|The Ruins|1791|e|ruin', 'Rose Macaulay|Pleasure of Ruins|1953|e|ruin', 'Anonymous|The Ruin|975|p|ruin', 'William Wordsworth|The Excursion|1814|p|ruin',
    'Georg Simmel|The Ruin|1911|e|ruin', 'W. B. Yeats|The Tower|1928|p|ruin', 'John Ruskin|The Stones of Venice|1851|e|ruin', 'Percy Bysshe Shelley|Alastor; or, The Spirit of Solitude|1816|p|ruin',
    'Arnold van Gennep|The Rites of Passage|1909|e|threshold', 'Victor Turner|The Ritual Process|1969|e|threshold', 'Ovid|Metamorphoses|8|p|threshold', 'Sophocles|Oedipus at Colonus|-401|d|threshold',
    'Rainer Maria Rilke|The Notebooks of Malte Laurids Brigge|1910|n|threshold', 'Rainer Maria Rilke|Sonnets to Orpheus|1923|p|threshold', 'Walter Benjamin|Berlin Childhood around 1900|1950|e|threshold',
    'Walter Benjamin|One-Way Street|1928|e|threshold', 'Joseph Conrad|The Shadow-Line|1917|n|threshold', 'Virginia Woolf|Mrs Dalloway|1925|n|threshold', 'Lewis Carroll|Alice’s Adventures in Wonderland|1865|n|threshold',
    'Seamus Heaney|Seeing Things|1991|p|threshold', 'Plato|Phaedo|-360|s|threshold', 'William Shakespeare|The Winter’s Tale|1611|d|threshold', 'Nathaniel Hawthorne|The Scarlet Letter|1850|n|threshold',
    'Robert Frost|New Hampshire|1923|p|dark-wood', 'Nathaniel Hawthorne|Mosses from an Old Manse|1846|e|dark-wood', 'Jacob and Wilhelm Grimm|Children’s and Household Tales|1812|e|dark-wood',
    'Edmund Spenser|The Faerie Queene|1590|p|dark-wood', 'John Bunyan|The Pilgrim’s Progress|1678|e|dark-wood', 'John of the Cross|Dark Night of the Soul|1579|p|dark-wood',
    'Algernon Blackwood|The Willows|1907|e|dark-wood', 'John Milton|Paradise Lost|1667|p|dark-wood',
  ];
  // How a place in a book is cited, where it is known: [scheme, count]. Anything else is cited by page.
  var LOC = {
    'w-moby-dick': ['n', 135], 'w-confessions': ['sb', 13], 'w-urn-burial': ['n', 5], 'w-religio-medici': ['sec', 60], 'w-divine-comedy': ['dante'],
    'w-montaigne': ['bk', 3], 'w-lucretius': ['pb', 6], 'w-walden': ['n', 18], 'w-cape-cod': ['n', 10], 'w-origin': ['n', 14], 'w-beagle': ['n', 21],
    'w-frankenstein': ['n', 24], 'w-pym': ['n', 25], 'w-odyssey': ['bk', 24], 'w-kjv': ['bible'], 'w-tempest': ['d5'], 'w-ancient-mariner': ['pl', 625],
    'w-snark': ['snark'], 'w-ulysses': ['ep', 18], 'w-pensees': ['sec', 924], 'w-heart-of-darkness': ['pt', 3], 'w-to-the-lighthouse': ['pt', 3],
    'w-pliny': ['bk', 37], 'w-zhuangzi-giles': ['n', 33], 'w-leopardi': ['no', 41], 'w-four-quartets': ['quartets'], 'w-duino': ['el', 10],
    'w-sylvie-bruno': ['n', 25], 'w-phaedrus': ['steph'], 'w-novalis': ['frag', 114], 'w-pale-fire': ['pl', 999],
    'White-Jacket': ['n', 93], 'The Confidence-Man': ['n', 45], 'Redburn': ['n', 62], 'Typee': ['n', 34], 'Omoo': ['n', 82], 'Mardi': ['n', 195],
    'Bleak House': ['n', 67], 'Great Expectations': ['n', 59], 'David Copperfield': ['n', 64], 'Dombey and Son': ['n', 62], 'Treasure Island': ['n', 34],
    'Kidnapped': ['n', 30], 'Lord Jim': ['n', 45], 'Fathers and Sons': ['n', 28], 'The Way of All Flesh': ['n', 86], 'The Scarlet Letter': ['n', 24],
    'Through the Looking-Glass': ['n', 12], 'Alice’s Adventures in Wonderland': ['n', 12], 'The Island of Doctor Moreau': ['n', 22],
    'Lycidas': ['pl', 193], 'In Memoriam A.H.H.': ['sec', 131], 'The Waste Land': ['pl', 433], 'Paradise Lost': ['pb', 12], 'The Prelude': ['pb', 14],
    'The Excursion': ['pb', 9], 'The Iliad': ['pb', 24], 'The Aeneid': ['pb', 12], 'Metamorphoses': ['pb', 15], 'The Seafarer': ['pl', 124],
    'Alastor; or, The Spirit of Solitude': ['pl', 720], 'Oedipus at Colonus': ['pl', 1779], 'Elements': ['sb', 13], 'The Histories': ['sb', 9],
    'Institutio Oratoria': ['sb', 12], 'The Consolation of Philosophy': ['sb', 5], 'Novum Organum': ['sb', 2], 'Outlines of Pyrrhonism': ['sb', 3],
    'De Oratore': ['sb', 3], 'Utopia': ['bk', 2], 'On Certainty': ['sec', 676], 'Thus Spoke Zarathustra': ['pt', 4],
    'King Lear': ['d5'], 'Hamlet': ['d5'], 'Pericles': ['d5'], 'Twelfth Night': ['d5'], 'The Winter’s Tale': ['d5'],
  };
  var PAGES = { n: 380, p: 140, e: 260, d: 90, s: 240 };
  var BIBLE = [['Genesis', 50], ['Exodus', 40], ['Job', 42], ['Psalm', 150], ['Proverbs', 31], ['Ecclesiastes', 12], ['Isaiah', 66], ['Jonah', 4], ['Matthew', 28], ['Luke', 24], ['John', 21], ['Revelation', 22]];
  var MINOR = [
    ['unlit', 'the cooper at Uig'], ['unlit', 'Mrs Leask'], ['unlit', 'the minister’s wife'], ['unlit', 'the boy at the oars'], ['unlit', 'Lieutenant Otway'],
    ['unlit', 'Walker, the engraver'], ['unlit', 'old Seonaid'], ['unlit', 'the Board’s clerk'], ['unlit', 'Coinneach Bàn'], ['unlit', 'the pilot from Carloway'],
    ['unlit', 'the quartermaster'], ['unlit', 'the factor’s man'], ['unlit', 'the girl at the well'], ['unlit', 'the master of the Agnes Rae'], ['unlit', 'the Hydrographer'],
    ['unlit', 'the tacksman'], ['unlit', 'the leadsman, Pirie'], ['unlit', 'Garrow’s father'], ['unlit', 'the widow MacAulay'], ['unlit', 'the surgeon'],
    ['datum', 'Mrs Dutton'], ['datum', 'the estate agent'], ['datum', 'Uncle Stas'], ['datum', 'the loss adjuster'], ['datum', 'Farrar’s son'],
    ['datum', 'the brine pumper'], ['datum', 'Auntie Jean'], ['datum', 'the vicar at Witton'], ['datum', 'the man from the Board'], ['datum', 'the chainman'],
    ['datum', 'the archivist at Chester'], ['datum', 'the neighbour with the dog'], ['datum', 'Lucy’s tutor'], ['datum', 'the solicitor'], ['datum', 'the girl on the bridge'],
    ['datum', 'the binder, Mr Ashe'], ['datum', 'the landlord of the tilted pub'], ['datum', 'the council surveyor'], ['datum', 'Babcia'], ['datum', 'the skip driver'],
  ];
  var PLACES = ['Leith', 'Northwich', 'Uig', 'Muros', 'Taunton', 'Chester', 'the map room', 'Portobello', 'the Meadows', 'Cramond', 'Anderton', 'the night train', 'Stornoway', 'Winsford', 'the Shore'];
  var MS = [
    { id: 'ms-unlit', key: 'unlit', title: 'The Unlit Coast', chapters: 24, unit: 'ch.', cluster: 'blank', year: 2019 },
    { id: 'ms-datum', key: 'datum', title: 'Datum', chapters: 18, unit: 'ch.', cluster: 'datum', year: 2015 },
    { id: 'ms-doubtful', key: 'doubtful', title: 'Existence Doubtful', chapters: 11, unit: 'essay', cluster: 'doubt', year: 2017 },
  ];

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function now() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function shortTitle(t) { return t.split(/[;:(]/)[0].replace(/,\s*$/, '').trim(); }

  function makeGraph(opts) {
    opts = opts || {};
    var N = Math.max(60, Math.min(20000, Math.round(opts.nodes == null ? 5000 : opts.nodes)));
    var seed = opts.seed == null ? 1 : opts.seed | 0;
    var t0 = now();
    var rnd = mulberry32(seed * 2654435761 + N);
    function ri(n) { return Math.floor(rnd() * n); }
    function pick(a) { return a[ri(a.length)]; }
    function chance(p) { return rnd() < p; }
    var hasCorpus = !!(A.works && A.motifs && typeof A.entry === 'function');

    // ---------------------------------------------------------------- clusters
    var K = Math.max(18, Math.min(CLUSTERS.length, Math.round(18 + (Math.log(N) / Math.LN10 - 2.7) * 7)));
    var clusters = [], clusterOf = Object.create(null);
    var motifById = Object.create(null);
    if (hasCorpus) A.motifs.forEach(function (m) { motifById[m.id] = m; });
    for (var ci = 0; ci < K; ci++) {
      var cm = motifById['m-' + CLUSTERS[ci][0]];
      clusters.push({
        id: 'k-' + CLUSTERS[ci][0], index: ci, name: cm ? cm.name : CLUSTERS[ci][1], motif: 'm-' + CLUSTERS[ci][0],
        size: 0, keywords: CLUSTERS[ci][2].slice(), since: cm ? cm.since : 2011,
      });
      clusterOf[CLUSTERS[ci][0]] = ci;
    }
    function clusterForKey(key) {
      var guard = 0;
      while (clusterOf[key] === undefined && guard++ < 6) key = FALLBACK[key] || 'blank';
      return clusterOf[key] === undefined ? 0 : clusterOf[key];
    }
    function clusterForMotifs(ms) {
      if (ms) for (var i = 0; i < ms.length; i++) { var k = ms[i].replace(/^m-/, ''); if (clusterOf[k] !== undefined) return clusterOf[k]; }
      return ms && ms.length ? clusterForKey(ms[0].replace(/^m-/, '')) : -1;
    }

    // ---------------------------------------------------------------- nodes and edges
    var nodes = [], edges = [], byRef = Object.create(null), seen = new Set();
    var members = [], pools = [];           // per cluster: node indices; and a degree-weighted pool for preferential attachment
    for (ci = 0; ci < K; ci++) { members.push([]); pools.push([]); }
    var degree = [];

    function addNode(label, type, cluster, year, provenance, ref, id) {
      var i = nodes.length;
      nodes.push({ id: id || ref || 'n-' + ('00000' + i).slice(-5), index: i, label: label, type: type, cluster: cluster, weight: 0, year: year, provenance: provenance, ref: ref || null, degree: 0, x: 0, y: 0 });
      members[cluster].push(i); pools[cluster].push(i); degree.push(0);
      if (ref) byRef[ref] = i;
      return i;
    }
    function addEdge(a, b, kind, weight, provenance, confidence) {
      if (a === b || a == null || b == null) return false;
      var key = a < b ? a * 32768 + b : b * 32768 + a;
      if (seen.has(key)) return false;
      seen.add(key);
      edges.push({ source: a, target: b, kind: kind, weight: Math.round(weight * 100) / 100, provenance: provenance, confidence: confidence == null ? 1 : Math.round(confidence * 100) / 100 });
      degree[a]++; degree[b]++;
      pools[nodes[a].cluster].push(a); pools[nodes[b].cluster].push(b);
      return true;
    }
    function yearOf(iso, fallback) { var y = iso ? parseInt(String(iso).slice(0, 4), 10) : NaN; return y >= 2011 && y <= 2026 ? y : fallback; }

    // ---------------------------------------------------------------- 1. the real corpus
    var realChapters = [], realWorks = [], authorIndex = Object.create(null), realCount = 0;
    if (hasCorpus) {
      var plan = [];      // [id, type, clusterFn] in priority order; truncated if N is smaller than the corpus
      var annsByTarget = Object.create(null);
      A.annotations.forEach(function (a) { (annsByTarget[a.target] || (annsByTarget[a.target] = [])).push(a); });
      var referenced = Object.create(null);
      var markRef = function (id) { if (A.typeOf(id) === 'block' || A.typeOf(id) === 'footnote') referenced[id] = 1; };
      A.annotations.forEach(function (a) { markRef(a.target); a.links.forEach(markRef); });
      A.discoveries.forEach(function (d) { d.nodes.forEach(function (n) { markRef(n.ref); }); });
      A.summons.forEach(function (s) { markRef(s.anchor.ref); s.residue.crossrefs.forEach(function (c) { markRef(c.from); markRef(c.to); }); });
      A.agents.forEach(function (ag) {
        ag.memory.interpretations.forEach(function (x) { markRef(x.target); });
        ag.memory.hypotheses.forEach(function (x) { x.evidence.forEach(function (e) { markRef(e.ref); }); });
      });
      A.memories.forEach(function (h) { h.links.forEach(markRef); });

      var workCluster = Object.create(null);
      A.works.forEach(function (w) { workCluster[w.id] = Math.max(0, clusterForMotifs(w.motifs)); });
      var cOf = function (id) {      // cluster of any corpus id
        var e = A.entry(id); if (!e) return 0;
        var x = e.item, c = clusterForMotifs(x.motifs);
        if (c >= 0) return c;
        switch (e.type) {
          case 'motif': return clusterForKey(id.slice(2));
          case 'block': case 'footnote':
            var an = annsByTarget[id];
            if (an && (c = clusterForMotifs(an[0].motifs)) >= 0) return c;
            return workCluster[A.get(e.parent).workId];
          case 'text': return workCluster[x.workId];
          case 'passage': return workCluster[e.parent];
          case 'character': return Math.max(0, clusterForMotifs(A.get(e.parent).motifs));
          case 'interpretation': return cOf(x.target);
          case 'hypothesis': return x.evidence.length ? cOf(x.evidence[0].ref) : 0;
          default: return 0;
        }
      };
      var yOf = function (id) {
        var e = A.entry(id), x = e.item;
        switch (e.type) {
          case 'motif': return x.since;
          case 'passage': case 'block': case 'footnote':
            var an = annsByTarget[id];
            if (an) return yearOf(an.map(function (a) { return a.date; }).sort()[0], 2011);
            return yearOf(A.get(e.type === 'passage' ? e.parent : A.get(e.parent).workId).acquired, 2011);
          case 'text': return yearOf(A.get(x.workId).acquired, 2011);
          case 'character': return yearOf(A.get(e.parent).started, 2015);
          case 'chapter': return yearOf(x.lastEdited, 2020);
          default: return yearOf(A.dateOf(id), 2011);
        }
      };
      var typeMap = { work: 'work', manuscript: 'work', passage: 'passage', text: 'passage', block: 'passage', footnote: 'passage', annotation: 'note', interpretation: 'note', memory: 'memory', chapter: 'scene', character: 'character', motif: 'motif', hypothesis: 'hypothesis', discovery: 'discovery' };
      var want = function (id) { plan.push(id); };
      A.motifs.forEach(function (m) { want(m.id); });
      A.discoveries.forEach(function (d) { want(d.id); });
      A.agents.forEach(function (ag) { ag.memory.hypotheses.forEach(function (x) { want(x.id); }); });
      A.manuscripts.forEach(function (ms) { want(ms.id); ms.chapters.forEach(function (c) { want(c.id); }); });
      A.works.forEach(function (w) { want(w.id); });
      A.texts.forEach(function (t) { want(t.id); });
      A.memories.forEach(function (h) { want(h.id); });
      A.annotations.forEach(function (a) { want(a.id); });
      A.texts.forEach(function (t) { t.blocks.concat(t.footnotes).forEach(function (b) { if (referenced[b.id]) want(b.id); }); });
      A.works.forEach(function (w) { w.passages.forEach(function (p) { want(p.id); }); });
      A.agents.forEach(function (ag) { ag.memory.interpretations.forEach(function (x) { want(x.id); }); });
      A.manuscripts.forEach(function (ms) { ms.characters.forEach(function (c) { want(c.id); }); });
      var authors = [];
      A.works.forEach(function (w) { if (authors.indexOf(w.author) === -1) authors.push(w.author); });
      var roomForAuthors = Math.max(0, Math.min(authors.length + 1, N - plan.length));
      if (N >= 1500) A.texts.forEach(function (t) { t.blocks.concat(t.footnotes).forEach(function (b) { if (!referenced[b.id]) want(b.id); }); });
      if (plan.length > N) plan.length = N;

      plan.forEach(function (id) {
        var e = A.entry(id);
        var pv = A.provenanceOf(id);
        addNode(A.label(id), typeMap[e.type], cOf(id), yOf(id), PROVENANCES.indexOf(pv) === -1 ? 'human' : pv, id);
      });
      // authors
      if (roomForAuthors > 0) {
        authorIndex[A.meta.owner.name] = addNode(A.meta.owner.name, 'author', clusterForKey('doubt'), 2011, 'human', null, 'au-' + A.meta.owner.id);
        authors.slice(0, roomForAuthors - 1).forEach(function (name) {
          if (authorIndex[name] !== undefined) return;
          var first = null; A.works.forEach(function (w) { if (!first && w.author === name) first = w; });
          authorIndex[name] = addNode(name, 'author', workCluster[first.id], yearOf(first.acquired, 2011), 'book', null, 'au-' + first.id.slice(2));
        });
      }
      realCount = nodes.length;

      var nodeFor = function (id) {      // nearest ancestor that is a node
        var guard = 0;
        while (id && byRef[id] === undefined && guard++ < 4) { var e = A.entry(id); id = e ? (e.type === 'block' || e.type === 'footnote' ? e.parent : e.type === 'text' ? e.item.workId : e.parent) : null; }
        return id ? byRef[id] : null;
      };
      var link = function (from, to, kind, w, prov, conf) { var a = nodeFor(from), b = nodeFor(to); if (a != null && b != null) addEdge(a, b, kind, w, prov, conf); };
      var linkKind = function (to) { var t = A.typeOf(to); return t === 'memory' ? 'recalls' : (t === 'chapter' || t === 'manuscript' || t === 'character') ? 'drafts' : 'cites'; };

      A.works.forEach(function (w) {
        realWorks.push(w);
        if (authorIndex[w.author] !== undefined && byRef[w.id] !== undefined) addEdge(authorIndex[w.author], byRef[w.id], 'wrote', 1, w.id === 'w-tide-machine' ? 'human' : 'book');
        w.passages.forEach(function (p) { link(w.id, p.id, 'contains', 1, 'book'); });
        w.anchorTexts.forEach(function (t) { link(w.id, t, 'contains', 1, 'book'); });
      });
      A.texts.forEach(function (t) { t.blocks.concat(t.footnotes).forEach(function (b) { if (byRef[b.id] !== undefined) link(t.id, b.id, 'contains', 1, 'book'); }); });
      A.manuscripts.forEach(function (ms) {
        if (authorIndex[A.meta.owner.name] !== undefined && byRef[ms.id] !== undefined) addEdge(authorIndex[A.meta.owner.name], byRef[ms.id], 'wrote', 1, 'human');
        ms.chapters.forEach(function (c) { if (byRef[c.id] !== undefined) realChapters.push(c); link(ms.id, c.id, 'contains', 1, 'human'); });
        ms.characters.forEach(function (c) { link(ms.id, c.id, 'contains', 1, 'human'); });
      });
      A.motifs.forEach(function (m) { m.related.forEach(function (r) { link(m.id, r, 'echoes', 0.6, 'human'); }); });
      var motifLinks = function (x, prov) { (x.motifs || []).slice(0, 2).forEach(function (m) { link(x.id, m, 'echoes', 0.5, prov); }); };
      A.works.forEach(function (w) { motifLinks(w, 'human'); w.passages.forEach(function (p) { motifLinks(p, 'human'); }); });
      A.manuscripts.forEach(function (ms) {
        ms.chapters.forEach(function (c) {
          motifLinks(c, 'human');
          // a chapter echoes the (at most three) books with which it shares two or more motifs
          var near = [];
          A.works.forEach(function (w) { var n = 0; w.motifs.forEach(function (m) { if (c.motifs.indexOf(m) !== -1) n++; }); if (n >= 2) near.push([n, w.id]); });
          near.sort(function (a, b) { return b[0] - a[0]; }).slice(0, 3).forEach(function (x) { link(c.id, x[1], 'echoes', 0.3 + 0.1 * x[0], 'human'); });
        });
      });
      A.annotations.forEach(function (a) {
        link(a.id, a.target, 'annotates', 0.8, 'human');
        a.links.forEach(function (l) { link(a.id, l, linkKind(l), 0.6, 'human'); });
        motifLinks({ id: a.id, motifs: a.motifs.slice(0, 1) }, 'human');
      });
      A.memories.forEach(function (h) {
        h.links.forEach(function (l) { link(h.id, l, linkKind(l), 0.6, 'human'); });
        motifLinks(h, 'human');
      });
      A.agents.forEach(function (ag) {
        ag.memory.interpretations.forEach(function (x) { link(x.id, x.target, 'annotates', 0.7, ag.id, x.confidence); });
        ag.memory.hypotheses.forEach(function (x) {
          x.evidence.forEach(function (ev) { link(x.id, ev.ref, 'inferred', ev.weight < 0 ? 0.25 : 0.6, ag.id, x.confidence); });
        });
      });
      A.discoveries.forEach(function (d) {
        d.nodes.forEach(function (n) { link(d.id, n.ref, 'inferred', 0.5 + d.strength * 0.5, d.agent, d.strength); });
        for (var i = 0; i + 1 < d.nodes.length; i++) {
          var a = nodeFor(d.nodes[i].ref), b = nodeFor(d.nodes[i + 1].ref);
          if (a != null && b != null && nodes[a].cluster !== nodes[b].cluster) addEdge(a, b, 'bridges', 0.4 + d.strength * 0.5, d.agent, d.strength);
        }
        motifLinks({ id: d.id, motifs: d.motifs.slice(0, 1) }, d.agent);
      });
      A.summons.forEach(function (s) {
        s.residue.crossrefs.forEach(function (c) { link(c.from, c.to, 'inferred', 0.7, s.agent, 0.8); });
      });
    }

    // Settle each real node into the cluster where most of its links lie (motifs stay where they are),
    // so that the clusters are communities as well as themes.
    var realEdges = edges.length;
    if (realCount) {
      var adj = nodes.map(function () { return []; }), home = nodes.map(function (n) { return n.cluster; });
      edges.forEach(function (e) { adj[e.source].push(e.target); adj[e.target].push(e.source); });
      for (var round = 0; round < 3; round++) {
        for (var ri2 = 0; ri2 < nodes.length; ri2++) {
          if (nodes[ri2].type === 'motif') continue;
          var votes = []; for (ci = 0; ci < K; ci++) votes.push(0);
          votes[home[ri2]] += 1.5;
          for (var aj = 0; aj < adj[ri2].length; aj++) { var nb2 = nodes[adj[ri2][aj]]; votes[nb2.cluster] += nb2.type === 'motif' ? 1.25 : 1; }
          var best = home[ri2];
          for (ci = 0; ci < K; ci++) if (votes[ci] > votes[best]) best = ci;
          nodes[ri2].cluster = best;
        }
      }
      for (ci = 0; ci < K; ci++) { members[ci] = []; pools[ci] = []; }
      nodes.forEach(function (n) { members[n.cluster].push(n.index); pools[n.cluster].push(n.index); });
      edges.forEach(function (e) { pools[nodes[e.source].cluster].push(e.source); pools[nodes[e.target].cluster].push(e.target); });
    }

    // ---------------------------------------------------------------- 2. synthetic expansion
    var S = N - nodes.length;
    var labels = new Set(nodes.map(function (n) { return n.label; }));
    function unique(make) { var l, tries = 0; do { l = make(); } while (labels.has(l) && ++tries < 6); if (labels.has(l)) l += ' (' + (nodes.length % 97 + 2) + ')'; labels.add(l); return l; }
    function dateIn(year, agent) {
      var m = agent && year === 2025 ? 3 + ri(10) : 1 + ri(12), d = 1 + ri(28);
      if (year === TODAY.y && m === TODAY.m && d > TODAY.d) d = 1 + ri(TODAY.d);
      return d + ' ' + MONTHS[m - 1] + ' ' + year;
    }
    function yearIn(c, agent) {
      if (agent) return chance(0.45) ? 2025 : 2026;
      var since = Math.max(2011, clusters[c].since || 2011);
      return since + Math.floor((2026 - since + 1) * Math.pow(rnd(), 0.75));
    }
    function kw(c) { return pick(clusters[c].keywords); }

    if (S > 0) {
      // target sizes: heavy-tailed, largest cluster first
      var wsum = 0, wts = [];
      for (ci = 0; ci < K; ci++) { var wt = Math.pow(ci + 1, -0.85) * (0.85 + 0.3 * rnd()); wts.push(wt); wsum += wt; }
      var quota = [], qsum = 0;
      for (ci = 0; ci < K; ci++) { var q = Math.max(0, Math.round(N * wts[ci] / wsum) - members[ci].length); quota.push(q); qsum += q; }
      for (ci = 0; ci < K; ci++) quota[ci] = qsum ? Math.floor(quota[ci] * S / qsum) : 0;
      var left = S - quota.reduce(function (a, b) { return a + b; }, 0);
      for (ci = 0; left > 0; ci = (ci + 1) % K, left--) quota[ci]++;

      // works per cluster (real ones first), with attachment weights
      var worksIn = [], ww = [];
      for (ci = 0; ci < K; ci++) { worksIn.push([]); ww.push([]); }
      var workMeta = Object.create(null);     // node index -> { short, form }
      realWorks.forEach(function (w) {
        var i = byRef[w.id]; if (i === undefined) return;
        var lc = LOC[w.id] || [];
        workMeta[i] = { short: w.short, scheme: lc[0], max: lc[1], pages: w.pages };
        worksIn[nodes[i].cluster].push(i); ww[nodes[i].cluster].push(2 + w.annotationCount / 14);
      });
      // shelf: shuffle, drop anything already in the library, place in clusters
      var have = Object.create(null);
      realWorks.forEach(function (w) { have[(w.author + '|' + shortTitle(w.title)).toLowerCase()] = 1; });
      var shelf = SHELF.map(function (s) { var p = s.split('|'); return { author: p[0], title: p[1], year: +p[2], form: p[3], key: p[4] }; })
        .filter(function (b) { return !have[(b.author + '|' + shortTitle(b.title)).toLowerCase()]; });
      for (var si = shelf.length - 1; si > 0; si--) { var sj = ri(si + 1), tmp = shelf[si]; shelf[si] = shelf[sj]; shelf[sj] = tmp; }
      var nShelf = Math.min(shelf.length, Math.round(S * 0.055));
      for (si = 0; si < nShelf && nodes.length < N; si++) {
        var b = shelf[si], c = clusterForKey(b.key), y = yearIn(c, false);
        var wi = addNode(b.title, 'work', c, y, 'book', null);
        labels.add(b.title);
        var lc2 = LOC[b.title] || [];
        workMeta[wi] = { short: shortTitle(b.title), scheme: lc2[0], max: lc2[1], pages: PAGES[b.form] || 240 };
        worksIn[c].push(wi); ww[c].push(0.6 + rnd() * rnd() * 4);
        quota[c]--;
        if (authorIndex[b.author] === undefined && nodes.length < N) { authorIndex[b.author] = addNode(b.author, 'author', c, y, 'book', null); labels.add(b.author); quota[c]--; }
        if (authorIndex[b.author] !== undefined) addEdge(authorIndex[b.author], wi, 'wrote', 1, 'book');
      }
      var allWorks = []; for (ci = 0; ci < K; ci++) allWorks = allWorks.concat(worksIn[ci]);
      function pickWork(c) {
        var list = worksIn[c], w = ww[c];
        if (!list.length || chance(0.05)) return allWorks.length ? pick(allWorks) : null;
        var tot = 0, i; for (i = 0; i < w.length; i++) tot += w[i];
        var r = rnd() * tot; for (i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
        return list[list.length - 1];
      }
      function loc(m) {
        var x = m.max;
        switch (m.scheme) {
          case 'n': return 'ch. ' + (1 + ri(x)) + ' · ¶' + (1 + ri(32));
          case 'pb': return 'bk. ' + (1 + ri(x)) + ' · l. ' + (1 + ri(620));
          case 'pl': return 'l. ' + (1 + ri(x));
          case 'sb': return 'bk. ' + (1 + ri(x)) + ' · §' + (1 + ri(30));
          case 'bk': return 'bk. ' + (1 + ri(x)) + ' · ¶' + (1 + ri(40));
          case 'pt': return 'pt. ' + (1 + ri(x)) + ' · ¶' + (1 + ri(70));
          case 'ep': return 'ep. ' + (1 + ri(x)) + ' · p. ' + (1 + ri(48));
          case 'sec': return '§' + (1 + ri(x));
          case 'no': return 'no. ' + (1 + ri(x)) + ' · l. ' + (1 + ri(40));
          case 'el': return 'Elegy ' + (1 + ri(x)) + ' · l. ' + (1 + ri(90));
          case 'frag': return 'fragment ' + (1 + ri(x));
          case 'd5': return (1 + ri(5)) + '.' + (1 + ri(3)) + '.' + (1 + ri(220));
          case 'dante': return ['Inferno', 'Purgatorio', 'Paradiso'][ri(3)] + ' ' + (1 + ri(33)) + ' · l. ' + (1 + ri(136));
          case 'bible': var bb = pick(BIBLE); return bb[0] + ' ' + (1 + ri(bb[1])) + ':' + (1 + ri(18));
          case 'snark': return 'Fit ' + (1 + ri(8)) + ' · st. ' + (1 + ri(14));
          case 'quartets': return ['Burnt Norton', 'East Coker', 'The Dry Salvages', 'Little Gidding'][ri(4)] + ' ' + ['I', 'II', 'III', 'IV', 'V'][ri(5)];
          case 'steph': return (230 + ri(49)) + 'abcde'.charAt(ri(5));
          default: return 'p. ' + (3 + ri(Math.max(12, m.pages - 8)));
        }
      }
      // characters: a fixed cast of minor figures; room is kept for them
      var cast = MINOR.slice(0, Math.max(0, Math.min(MINOR.length, Math.round(S * 0.012), N - nodes.length)));
      var rest = quota.map(function (q) { return Math.max(0, q); });
      var over = rest.reduce(function (a, b) { return a + b; }, 0) - (N - nodes.length - cast.length);
      for (ci = 0; over > 0; ci = (ci + 1) % K) if (rest[ci] > 0) { rest[ci]--; over--; }
      var scenesIn = [], memIn = [], passIn = [], subMotif = [], agentNodes = [];
      for (ci = 0; ci < K; ci++) { scenesIn.push([]); memIn.push([]); passIn.push([]); subMotif.push([]); }
      nodes.forEach(function (n) { if (n.type === 'passage') passIn[n.cluster].push(n.index); else if (n.type === 'memory') memIn[n.cluster].push(n.index); else if (n.type === 'scene') scenesIn[n.cluster].push(n.index); });
      var allChapterNodes = realChapters.map(function (c) { return byRef[c.id]; });
      var chapterNodesIn = []; for (ci = 0; ci < K; ci++) chapterNodesIn.push([]);
      allChapterNodes.forEach(function (i) { chapterNodesIn[nodes[i].cluster].push(i); });
      function pref(c) { var p = pools[c]; return p.length ? p[ri(p.length)] : null; }
      function prefOf(list, c) {      // prefer a well-connected member of list
        if (!list.length) return null;
        var a = list[ri(list.length)], b = list[ri(list.length)];
        return degree[a] >= degree[b] ? a : b;
      }

      for (ci = 0; ci < K; ci++) {
        var r = rest[ci]; if (r <= 0) continue;
        var hub = byRef[clusters[ci].motif];
        var nMotif = Math.min(clusters[ci].keywords.length, Math.round(r * 0.022));
        var nHyp = Math.round(r * 0.04), nDisc = Math.round(r * 0.016), nScene = Math.round(r * 0.07);
        var nMem = Math.round(r * 0.11), nNote = Math.round(r * 0.25);
        var nPass = Math.max(0, r - nMotif - nHyp - nDisc - nScene - nMem - nNote);
        var k, i, y, ag, label, wk, p;

        for (k = 0; k < nMotif; k++) {
          label = unique(function () { return clusters[ci].keywords[k]; });
          i = addNode(label, 'motif', ci, yearIn(ci, false), 'human', null);
          subMotif[ci].push(i);
          if (hub !== undefined) addEdge(i, hub, 'echoes', 0.7, 'human');
        }
        for (k = 0; k < nPass; k++) {
          wk = pickWork(ci);
          var meta = wk != null ? workMeta[wk] : null;
          label = unique(function () { return meta ? meta.short + ' · ' + loc(meta) : 'commonplace book · ' + kw(ci) + ' · p. ' + (1 + ri(180)); });
          y = Math.max(yearIn(ci, false), wk != null ? nodes[wk].year : 2011);
          i = addNode(label, 'passage', ci, y, 'book', null);
          if (wk != null) addEdge(wk, i, 'contains', 1, 'book');
          if (passIn[ci].length && chance(0.7)) addEdge(i, prefOf(passIn[ci], ci), 'echoes', 0.3 + rnd() * 0.4, 'human');
          passIn[ci].push(i);
        }
        for (k = 0; k < nNote; k++) {
          ag = chance(0.28) ? pick(AGENTS) : null; y = yearIn(ci, ag);
          p = prefOf(passIn[ci], ci);
          label = unique(function () {
            var d = dateIn(y, ag), t = ri(5);
            if (ag) return (t < 2 ? 'gloss' : t < 4 ? 'reading' : 'margin') + ' (' + AGENT_NAME[ag] + '), ' + d + ' — ' + kw(ci);
            return t === 0 ? 'note, ' + d + ' — on ' + kw(ci) : t === 1 ? 'marginal note, ' + d + ' — ' + kw(ci) : t === 2 ? 'question, ' + d + ' — ' + kw(ci) + '?' : t === 3 ? 'index card, ' + d + ' — ' + kw(ci) : 'pencil, ' + d + ' — against ' + kw(ci);
          });
          i = addNode(label, 'note', ci, y, ag || 'human', null);
          if (ag) agentNodes.push(i);
          if (p != null) addEdge(i, p, 'annotates', 0.8, ag || 'human', ag ? 0.5 + rnd() * 0.45 : 1);
          if (chance(0.3)) { wk = pickWork(ci); if (wk != null) addEdge(i, wk, 'cites', 0.5, ag || 'human', ag ? 0.5 + rnd() * 0.45 : 1); }
        }
        for (k = 0; k < nMem; k++) {
          y = yearIn(ci, false);
          label = unique(function () {
            var d = dateIn(y), t = ri(8);
            return t < 3 ? 'journal, ' + d + ' — ' + kw(ci) : t === 3 ? 'reading log, ' + d + ' — ' + kw(ci) : t === 4 ? 'voice note, ' + d + ' — ' + kw(ci) : t === 5 ? 'dream, ' + d + ' — ' + kw(ci) : t === 6 ? 'fragment, ' + d + ' — ' + kw(ci) : 'photo, ' + d + ' — ' + pick(PLACES);
          });
          i = addNode(label, 'memory', ci, y, 'human', null);
          if (chance(0.5)) { wk = pickWork(ci); if (wk != null) addEdge(i, wk, 'cites', 0.5, 'human'); }
          if (memIn[ci].length && chance(0.6)) addEdge(i, prefOf(memIn[ci], ci), 'recalls', 0.6, 'human');
          else if (passIn[ci].length) addEdge(i, prefOf(passIn[ci], ci), 'cites', 0.5, 'human');
          memIn[ci].push(i);
        }
        for (k = 0; k < nScene; k++) {
          var chNode = chapterNodesIn[ci].length && chance(0.45) ? pick(chapterNodesIn[ci]) : allChapterNodes.length ? pick(allChapterNodes) : null;
          var ms = MS[ri(MS.length)], chN = 1 + ri(ms.chapters);
          if (chNode != null) { var chRef = nodes[chNode].ref; ms = MS.filter(function (m) { return chRef.indexOf(m.id) === 0; })[0] || ms; chN = parseInt(chRef.split('/')[1], 10); }
          label = unique(function () {
            var t = ri(6);
            return t < 3 ? ms.title + ' · ' + ms.unit + ' ' + chN + ' · ' + (ms.unit === 'essay' ? '¶' + (1 + ri(30)) : 'scene ' + (1 + ri(9)))
              : t < 5 ? ms.title + ' · ' + ms.unit + ' ' + chN + ' · draft ' + 'bcdefg'.charAt(ri(6)) + ', ' + MONTHS[ri(12)] + ' ' + (Math.max(ms.year, 2015) + ri(2027 - Math.max(ms.year, 2015)))
                : 'cut from ' + ms.title + ' — ' + kw(ci);
          });
          y = Math.max(ms.year, yearIn(ci, false));
          i = addNode(label, 'scene', ci, y, 'human', null);
          if (chNode != null) addEdge(chNode, i, 'contains', 1, 'human');
          if (passIn[ci].length && chance(0.55)) addEdge(i, prefOf(passIn[ci], ci), 'cites', 0.5, 'human');
          if (memIn[ci].length && chance(0.45)) addEdge(prefOf(memIn[ci], ci), i, 'drafts', 0.7, 'human');
          scenesIn[ci].push(i);
        }
        for (k = 0; k < nHyp; k++) {
          ag = pick(AGENTS); y = yearIn(ci, ag);
          var other = clusters[(ci + 1 + ri(K - 1)) % K];
          label = unique(function () {
            var t = ri(5), a = kw(ci), b2 = kw(ci);
            return t === 0 && a !== b2 ? '“' + cap(a) + '” and “' + b2 + '” are one image'
              : t === 1 ? '“' + cap(a) + '” is really about ' + pick(other.keywords)
                : t === 2 ? '“' + cap(a) + '” enters the notes in ' + (2011 + ri(15))
                  : t === 3 ? 'The passages on ' + a + ' thin out after ' + (2014 + ri(11))
                    : '“' + cap(a) + '” is borrowed, not invented';
          });
          i = addNode(label, 'hypothesis', ci, y, ag, null);
          agentNodes.push(i);
          var conf = 0.2 + rnd() * 0.75, ne = 2 + ri(3);
          for (var e2 = 0; e2 < ne; e2++) addEdge(i, chance(0.86) ? pref(ci) : pref(other.index), 'inferred', 0.3 + conf * 0.5, ag, conf);
        }
        for (k = 0; k < nDisc; k++) {
          ag = pick(AGENTS); y = yearIn(ci, ag);
          var far = clusters[(ci + 1 + ri(K - 1)) % K];
          label = unique(function () {
            var t = ri(4), a = kw(ci);
            return t === 0 ? cap(a) + ' / ' + pick(far.keywords) : t === 1 ? cap(a) + ', twice' : t === 2 ? 'What ' + a + ' and ' + pick(far.keywords) + ' share' : cap(a) + ', in two hands';
          });
          i = addNode(label, 'discovery', ci, y, ag, null);
          agentNodes.push(i);
          var st = 0.1 + rnd() * 0.85, nn = 3 + ri(3);
          for (var e3 = 0; e3 < nn; e3++) addEdge(i, e3 < 2 || chance(0.6) ? pref(ci) : pref(far.index), 'inferred', 0.4 + st * 0.5, ag, st);
        }
      }

      // the minor cast
      cast.forEach(function (cpair) {
        if (nodes.length >= N) return;
        var ms = MS.filter(function (m) { return m.key === cpair[0]; })[0];
        var c = clusterForKey(ms.cluster), i = addNode(unique(function () { return cpair[1]; }), 'character', c, Math.max(ms.year, yearIn(c, false)), 'human', null);
        if (byRef[ms.id] !== undefined) addEdge(byRef[ms.id], i, 'contains', 1, 'human');
        var n = 1 + ri(3);
        for (var k = 0; k < n; k++) { var s = scenesIn[c].length ? pick(scenesIn[c]) : allChapterNodes.length ? pick(allChapterNodes) : null; if (s != null) addEdge(s, i, 'contains', 0.6, 'human'); }
      });
      // top up to exactly N with passages (rounding, cast shortfall)
      while (nodes.length < N) {
        ci = ri(K); var wk2 = pickWork(ci), m2 = wk2 != null ? workMeta[wk2] : null;
        var li = addNode(unique(function () { return m2 ? m2.short + ' · ' + loc(m2) : 'commonplace book · ' + kw(ci) + ' · p. ' + (1 + ri(180)); }), 'passage', ci, yearIn(ci, false), 'book', null);
        if (wk2 != null) addEdge(wk2, li, 'contains', 1, 'book');
      }

      // motif membership: a third of the synthetic nodes hang off their cluster's motif or a sub-motif
      for (var ni = realCount; ni < nodes.length; ni++) {
        var nd = nodes[ni];
        if (nd.type === 'motif' || nd.type === 'author' || !chance(0.3)) continue;
        var h2 = byRef[clusters[nd.cluster].motif], sub = subMotif[nd.cluster];
        var tgt = sub.length && (h2 === undefined || chance(0.45)) ? pick(sub) : h2;
        if (tgt !== undefined) addEdge(ni, tgt, 'echoes', 0.4, nd.provenance === 'book' ? 'human' : nd.provenance);
      }

      // densify inside clusters by preferential attachment until edges ≈ 3.5 × nodes
      var targetE = Math.min(Math.round(N * 3.5), Math.round(realEdges + S * 4.4)), guard = 0, cum = [], tot = 0;
      for (ci = 0; ci < K; ci++) { tot += members[ci].length; cum.push(tot); }
      while (edges.length < targetE && guard++ < targetE * 6) {
        var rr = rnd() * tot; ci = 0; while (cum[ci] < rr) ci++;
        var a = members[ci][ri(members[ci].length)];
        var cross = chance(0.04);
        var bnode = pref(cross ? (ci + 1 + ri(K - 1)) % K : ci);
        if (bnode == null || bnode === a || (a < realCount && bnode < realCount)) continue;
        var na = nodes[a], nb = nodes[bnode], kind, prov, conf2 = null;
        if (na.type === 'author' || nb.type === 'author' || na.type === 'character' || nb.type === 'character') continue;
        var agentA = AGENTS.indexOf(na.provenance) !== -1 ? na.provenance : AGENTS.indexOf(nb.provenance) !== -1 ? nb.provenance : null;
        if (agentA || chance(0.12)) { kind = 'inferred'; prov = agentA || pick(AGENTS); conf2 = 0.25 + rnd() * 0.7; }
        else if (na.type === 'memory' || nb.type === 'memory') { kind = 'recalls'; prov = 'human'; }
        else if (na.type === 'work' || nb.type === 'work' || ((na.type === 'note' || na.type === 'scene') && nb.type === 'passage')) { kind = 'cites'; prov = 'human'; }
        else if (na.type === 'note' && nb.type === 'scene') { kind = 'drafts'; prov = 'human'; }
        else { kind = 'echoes'; prov = 'human'; }
        addEdge(a, bnode, kind, 0.25 + rnd() * 0.5, prov, conf2);
      }
      // a few long-range bridges between the hubs of different clusters
      var nBridge = Math.max(6, Math.round(N * 0.004));
      for (var bi = 0; bi < nBridge; bi++) {
        var c1 = ri(K), c2 = (c1 + 1 + ri(K - 1)) % K;
        var h1 = prefOf(pools[c1], c1), hh = prefOf(pools[c2], c2);
        var byAgent = chance(0.6) ? pick(AGENTS) : null;
        if (h1 != null && hh != null) addEdge(h1, hh, 'bridges', 0.4 + rnd() * 0.5, byAgent || 'human', byAgent ? 0.3 + rnd() * 0.65 : 1);
      }
    }

    // ---------------------------------------------------------------- weights, layout seed, stats
    var maxDeg = 1, i2;
    for (i2 = 0; i2 < nodes.length; i2++) if (degree[i2] > maxDeg) maxDeg = degree[i2];
    for (ci = 0; ci < K; ci++) clusters[ci].size = members[ci].length;
    var GOLD = Math.PI * (3 - Math.sqrt(5));
    // Seed layout: pack the clusters as non-overlapping discs, largest at the centre, then normalise to the unit disc.
    var extent = 0;
    clusters.forEach(function (c, i) {
      var r = 0.6 * Math.sqrt(c.size / nodes.length) + 0.02, x = 0, y = 0;
      for (var t = i === 0 ? 0 : 1; t < 30000; t++) {
        var rad = 0.011 * Math.sqrt(t), ang = t * GOLD + seed, fits = true;
        x = rad * Math.cos(ang); y = rad * Math.sin(ang);
        for (var j = 0; j < i && fits; j++) { var dx = x - clusters[j].x, dy = y - clusters[j].y, need = r + clusters[j].r + 0.03; if (dx * dx + dy * dy < need * need) fits = false; }
        if (fits) break;
      }
      c.x = x; c.y = y; c.r = r;
      extent = Math.max(extent, Math.sqrt(x * x + y * y) + r);
      delete c.since;
    });
    clusters.forEach(function (c) {
      c.x = Math.round(c.x / extent * 1000) / 1000; c.y = Math.round(c.y / extent * 1000) / 1000; c.r = Math.round(c.r / extent * 1000) / 1000;
    });
    var lay = mulberry32(seed ^ 0x9e3779b9);
    for (i2 = 0; i2 < nodes.length; i2++) {
      var n2 = nodes[i2], cl = clusters[n2.cluster];
      n2.degree = degree[i2];
      n2.weight = Math.round((0.12 + 0.88 * Math.log(1 + degree[i2]) / Math.log(1 + maxDeg)) * 1000) / 1000;
      var rr2 = cl.r * Math.sqrt(lay()) * (1 - 0.7 * n2.weight), th = lay() * Math.PI * 2;
      n2.x = Math.round((cl.x + rr2 * Math.cos(th)) * 10000) / 10000;
      n2.y = Math.round((cl.y + rr2 * Math.sin(th)) * 10000) / 10000;
    }
    var byType = {}, byKind = {}, byProv = {}, inter = 0, inferred = 0, yMin = 9999, yMax = 0;
    TYPES.forEach(function (t) { byType[t] = 0; }); EDGE_KINDS.forEach(function (k) { byKind[k] = 0; }); PROVENANCES.forEach(function (p) { byProv[p] = 0; });
    nodes.forEach(function (n) { byType[n.type]++; byProv[n.provenance]++; if (n.year < yMin) yMin = n.year; if (n.year > yMax) yMax = n.year; });
    edges.forEach(function (e) { byKind[e.kind]++; if (nodes[e.source].cluster !== nodes[e.target].cluster) inter++; if (e.kind === 'inferred') inferred++; });
    var sorted = degree.slice().sort(function (a, b) { return a - b; });
    var isolated = 0; for (i2 = 0; i2 < sorted.length && sorted[i2] === 0; i2++) isolated++;
    var stats = {
      nodes: nodes.length, edges: edges.length, seed: seed, real: realCount, synthetic: nodes.length - realCount, clusters: K,
      edgesPerNode: Math.round(edges.length / nodes.length * 100) / 100,
      avgDegree: Math.round(2 * edges.length / nodes.length * 100) / 100,
      medianDegree: sorted[sorted.length >> 1], p90Degree: sorted[Math.floor(sorted.length * 0.9)], p99Degree: sorted[Math.floor(sorted.length * 0.99)], maxDegree: maxDeg,
      isolated: isolated, interClusterRatio: Math.round(inter / Math.max(1, edges.length) * 1000) / 1000,
      largestCluster: Math.max.apply(null, clusters.map(function (c) { return c.size; })), smallestCluster: Math.min.apply(null, clusters.map(function (c) { return c.size; })),
      yearRange: [yMin, yMax], byType: byType, byKind: byKind, byProvenance: byProv,
      ms: Math.round((now() - t0) * 10) / 10,
    };
    return { nodes: nodes, edges: edges, clusters: clusters, types: TYPES.slice(), edgeKinds: EDGE_KINDS.slice(), provenances: PROVENANCES.slice(), stats: stats };
  }

  /**
   * graphToTyped(graph) -> flat arrays. Codes index into types / edgeKinds / provenances.
   *   edges Uint32Array(2E) [s0,t0,s1,t1…]  edgeKind Uint8Array(E)  edgeProvenance Uint8Array(E)  edgeWeight, edgeConfidence Float32Array(E)
   *   nodeType, nodeCluster, nodeProvenance Uint8Array(N)  nodeWeight Float32Array(N)  nodeYear, nodeDegree Uint16Array(N)
   *   positions Float32Array(2N) [x0,y0,…] seed layout in roughly [-1,1]
   *   adjOffsets Uint32Array(N+1), adjNeighbors Uint32Array(2E), adjEdges Uint32Array(2E): CSR adjacency; the neighbours of i are
   *   adjNeighbors[adjOffsets[i] .. adjOffsets[i+1]) and adjEdges holds the matching edge indices.
   */
  function graphToTyped(g) {
    var N = g.nodes.length, E = g.edges.length, i, e;
    var t = {
      nodeCount: N, edgeCount: E, clusterCount: g.clusters.length,
      types: g.types.slice(), edgeKinds: g.edgeKinds.slice(), provenances: g.provenances.slice(),
      edges: new Uint32Array(E * 2), edgeKind: new Uint8Array(E), edgeProvenance: new Uint8Array(E),
      edgeWeight: new Float32Array(E), edgeConfidence: new Float32Array(E),
      nodeType: new Uint8Array(N), nodeCluster: new Uint8Array(N), nodeProvenance: new Uint8Array(N),
      nodeWeight: new Float32Array(N), nodeYear: new Uint16Array(N), nodeDegree: new Uint16Array(N),
      positions: new Float32Array(N * 2),
      adjOffsets: new Uint32Array(N + 1), adjNeighbors: new Uint32Array(E * 2), adjEdges: new Uint32Array(E * 2),
    };
    var ti = {}, ki = {}, pi = {};
    g.types.forEach(function (x, j) { ti[x] = j; }); g.edgeKinds.forEach(function (x, j) { ki[x] = j; }); g.provenances.forEach(function (x, j) { pi[x] = j; });
    for (i = 0; i < N; i++) {
      var n = g.nodes[i];
      t.nodeType[i] = ti[n.type]; t.nodeCluster[i] = n.cluster; t.nodeProvenance[i] = pi[n.provenance];
      t.nodeWeight[i] = n.weight; t.nodeYear[i] = n.year; t.positions[2 * i] = n.x || 0; t.positions[2 * i + 1] = n.y || 0;
    }
    for (i = 0; i < E; i++) {
      e = g.edges[i];
      t.edges[2 * i] = e.source; t.edges[2 * i + 1] = e.target;
      t.edgeKind[i] = ki[e.kind]; t.edgeProvenance[i] = pi[e.provenance]; t.edgeWeight[i] = e.weight; t.edgeConfidence[i] = e.confidence;
      t.nodeDegree[e.source]++; t.nodeDegree[e.target]++;
    }
    for (i = 0; i < N; i++) t.adjOffsets[i + 1] = t.adjOffsets[i] + t.nodeDegree[i];
    var fill = new Uint32Array(N);
    for (i = 0; i < E; i++) {
      e = g.edges[i];
      var a = t.adjOffsets[e.source] + fill[e.source]++, b = t.adjOffsets[e.target] + fill[e.target]++;
      t.adjNeighbors[a] = e.target; t.adjEdges[a] = i; t.adjNeighbors[b] = e.source; t.adjEdges[b] = i;
    }
    return t;
  }

  function def(name, fn) { Object.defineProperty(A, name, { value: fn, enumerable: false, writable: true, configurable: true }); }
  def('makeGraph', makeGraph);
  def('graphToTyped', graphToTyped);
  if (typeof module !== 'undefined' && module.exports) module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
