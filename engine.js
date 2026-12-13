(function attachAtlasEngine(root) {
  'use strict';

  var FIELD_CONFIG = [
    { name: 'ticker', weight: 9.0 },
    { name: 'name', weight: 4.2 },
    { name: 'industry', weight: 2.7 },
    { name: 'activityLabels', weight: 5.2 },
    { name: 'roles', weight: 3.7 },
    { name: 'quotes', weight: 1.15 },
  ];
  var ACTIVITY_FIELD_CONFIG = [
    { name: 'labelField', weight: 5.2 },
    { name: 'quoteField', weight: 1.15 },
    { name: 'roleField', weight: 3.7 },
  ];

  var STOP_WORDS = new Set(
    (
      'a an and are as at be been being but by for from has have in into is it its of on or ' +
      'our that the their this through to was were which while with within'
    ).split(/\s+/),
  );
  var QUERY_FILLER_WORDS = new Set(
    (
      'business businesses company companies firm firms stock stocks share shares market sector ' +
      'industry related relevant about around across among within keep system systems solution solutions ' +
      'equipment product products technology technologies'
    ).split(/\s+/),
  );

  // Matching a term from one of these groups adds one shared concept token to
  // both the query and document. This gives useful synonym matching without
  // flooding BM25 with a long list of loosely related words.
  var CONCEPT_ALIASES = {
    datacenter: [
      'data center',
      'data centers',
      'data centre',
      'data centres',
      'datacenter',
      'datacenters',
      'colocation',
      'colo',
      'server farm',
      'server farms',
      'hyperscale',
      'hyperscaler',
      'hyperscalers',
    ],
    cooling: [
      'cooling',
      'cooled',
      'cold',
      'cool',
      'coolant',
      'thermal',
      'thermal management',
      'liquid cooling',
      'immersion cooling',
      'hvac',
      'chiller',
      'chillers',
      'heat rejection',
      'heat management',
      'refrigeration',
      'cooler',
      'coolers',
      'air cooled',
      'liquid cooled',
    ],
    power: [
      'power',
      'electric',
      'electric power',
      'electricity',
      'electrical',
      'energy',
      'power generation',
      'power supply',
      'power supplies',
      'grid',
      'utility',
      'utilities',
      'ups',
      'backup power',
      'battery',
      'batteries',
      'transformer',
      'transformers',
      'generator',
      'generators',
    ],
    chips: [
      'chip',
      'chips',
      'semiconductor',
      'semiconductors',
      'gpu',
      'gpus',
      'accelerator',
      'accelerators',
      'processor',
      'processors',
      'silicon',
      'integrated circuit',
      'integrated circuits',
      'asic',
      'asics',
      'memory chip',
    ],
    networking: [
      'network',
      'networks',
      'networking',
      'connectivity',
      'ethernet',
      'switch',
      'switches',
      'router',
      'routers',
      'optical',
      'fiber',
      'fibers',
      'fibre',
      'fibres',
      'interconnect',
      'interconnection',
      'data transmission',
      'telecom',
      'telecommunications',
    ],
    role_supply: [
      'supplier',
      'suppliers',
      'supply',
      'supplies',
      'provided',
      'provider',
      'providers',
      'provides',
      'providing',
      'vendor',
      'vendors',
    ],
    role_manufacture: [
      'manufacturer',
      'manufacturers',
      'manufacture',
      'manufactures',
      'make',
      'makes',
      'made',
      'producer',
      'producers',
      'produce',
      'produces',
      'build',
      'builds',
      'built',
    ],
    role_customer: [
      'customer',
      'customers',
      'buyer',
      'buyers',
      'client',
      'clients',
      'user',
      'users',
      'operator',
      'operators',
      'uses',
      'used',
      'deploy',
      'deploys',
      'deployed',
      'operate',
      'operates',
    ],
    role_partner: [
      'partner',
      'partners',
      'partnership',
      'partnering',
      'integrator',
      'integrators',
      'incorporates',
      'include',
      'includes',
    ],
    role_competitor: [
      'competitor',
      'competitors',
      'competes',
      'competing',
      'alternative',
      'alternatives',
      'rival',
      'rivals',
    ],
    role_enabler: [
      'enable',
      'enables',
      'enabled',
      'enabling',
      'benefit',
      'benefits',
      'beneficiary',
      'beneficiaries',
      'supports',
      'support',
    ],
  };

  var ALIAS_INDEX = buildAliasIndex();
  var FIELD_NAMES = FIELD_CONFIG.map(function (field) {
    return field.name;
  });
  var K1 = 1.35;
  var BM25_B = 0.72;

  function safeString(value) {
    return value == null ? '' : String(value);
  }

  function words(text) {
    var found = safeString(text)
      .toLocaleLowerCase()
      .match(/[\p{L}\p{N}]+/gu);
    return found || [];
  }

  function normalizeWord(word) {
    var value = word.toLocaleLowerCase();
    if (value === 'electrical') return 'electric';
    if (value.length > 4 && value.slice(-3) === 'ies') return value.slice(0, -3) + 'y';
    if (value.length > 4 && value.slice(-2) === 'es' && /(?:ches|shes|sses|xes|zes)$/.test(value)) {
      return value.slice(0, -2);
    }
    if (value.length > 3 && value.slice(-1) === 's' && value.slice(-2) !== 'ss') {
      return value.slice(0, -1);
    }
    return value;
  }

  function normalizedWords(text) {
    return words(text).map(normalizeWord);
  }

  function normalizedPhrase(text) {
    return normalizedWords(text).join(' ');
  }

  function buildAliasIndex() {
    var aliases = [];
    Object.keys(CONCEPT_ALIASES).forEach(function (concept) {
      CONCEPT_ALIASES[concept].forEach(function (alias) {
        var phrase = normalizedPhrase(alias);
        if (phrase) aliases.push({ concept: concept, phrase: phrase });
      });
    });
    aliases.sort(function (left, right) {
      return right.phrase.length - left.phrase.length || left.phrase.localeCompare(right.phrase);
    });
    return aliases;
  }

  function aliasesIn(text) {
    var paddedText = ' ' + normalizedPhrase(text) + ' ';
    return ALIAS_INDEX.filter(function (entry) {
      if (paddedText.indexOf(' ' + entry.phrase + ' ') !== -1) {
        return true;
      }
      return false;
    });
  }

  function conceptsIn(text, includeRoles) {
    var result = new Set();
    aliasesIn(text).forEach(function (entry) {
      if (includeRoles || entry.concept.indexOf('role_') !== 0) {
        result.add('concept:' + entry.concept);
      }
    });
    return result;
  }

  function indexText(text, preserveShortWords, includeRoles) {
    var tokens = [];
    words(text).forEach(function (word) {
      var token = normalizeWord(word);
      if (!preserveShortWords && token.length > 1 && STOP_WORDS.has(token)) return;
      tokens.push(token);
    });
    conceptsIn(text, includeRoles).forEach(function (conceptToken) {
      tokens.push(conceptToken);
    });
    return tokens;
  }

  function activityValues(item, key) {
    if (!Array.isArray(item.activities)) return [];
    return item.activities
      .map(function (activity) {
        return activity && activity[key] != null ? safeString(activity[key]).trim() : '';
      })
      .filter(Boolean);
  }

  function makeDocument(item, index) {
    var activities = Array.isArray(item.activities) ? item.activities : [];
    var sourceFields = {
      ticker: safeString(item.ticker).trim(),
      name: safeString(item.name),
      industry: safeString(item.industry),
      activityLabels: activityValues(item, 'label').join(' '),
      roles: activityValues(item, 'role').join(' '),
      quotes: activityValues(item, 'quote').join(' '),
    };
    var fieldValues = {};
    FIELD_NAMES.forEach(function (field) {
      var value = sourceFields[field];
      fieldValues[field] = {
        text: value,
        tokens: indexText(value, field === 'ticker', field === 'roles'),
        frequencies: new Map(),
      };
      fieldValues[field].tokens.forEach(function (token) {
        fieldValues[field].frequencies.set(token, (fieldValues[field].frequencies.get(token) || 0) + 1);
      });
    });
    return {
      ticker: sourceFields.ticker,
      tickerKey: sourceFields.ticker.toLocaleUpperCase(),
      sourceIndex: index,
      fields: fieldValues,
      metadataTokens: new Set(
        ['ticker', 'name', 'industry'].reduce(function (all, field) {
          return all.concat(fieldValues[field].tokens);
        }, []),
      ),
      allTokens: new Set(
        FIELD_NAMES.reduce(function (all, field) {
          return all.concat(fieldValues[field].tokens);
        }, []),
      ),
      activities: activities,
      indexedActivities: activities.map(function (activity) {
        var source = activity && typeof activity === 'object' ? activity : {};
        var label = safeString(source.label);
        var quote = safeString(source.quote);
        var role = safeString(source.role);
        var labelField = makeIndexedField(label, false, false);
        var quoteField = makeIndexedField(quote, false, false);
        var roleField = makeIndexedField(role, false, true);
        return {
          source: activity,
          labelField: labelField,
          quoteField: quoteField,
          roleField: roleField,
          subjectTokens: new Set(labelField.tokens.concat(quoteField.tokens)),
          allTokens: new Set(labelField.tokens.concat(quoteField.tokens, roleField.tokens)),
        };
      }),
    };
  }

  function makeIndexedField(value, preserveShortWords, includeRoles) {
    var tokens = indexText(value, preserveShortWords, includeRoles);
    var frequencies = new Map();
    tokens.forEach(function (token) {
      frequencies.set(token, (frequencies.get(token) || 0) + 1);
    });
    return { text: value, tokens: tokens, frequencies: frequencies };
  }

  function dedupeDocuments(data) {
    var docs = [];
    var seen = new Set();
    (Array.isArray(data) ? data : []).forEach(function (item, index) {
      if (!item || typeof item !== 'object') return;
      var ticker = safeString(item.ticker).trim();
      var key = ticker.toLocaleUpperCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      docs.push(makeDocument(item, index));
    });
    return docs;
  }

  function buildFieldStats(docs) {
    var stats = {};
    FIELD_NAMES.forEach(function (field) {
      var totalLength = 0;
      var documentFrequency = new Map();
      docs.forEach(function (doc) {
        var indexed = doc.fields[field];
        totalLength += indexed.tokens.length;
        indexed.frequencies.forEach(function (_count, term) {
          documentFrequency.set(term, (documentFrequency.get(term) || 0) + 1);
        });
      });
      stats[field] = {
        averageLength: docs.length ? totalLength / docs.length : 0,
        documentFrequency: documentFrequency,
      };
    });
    return stats;
  }

  function queryComponents(text) {
    var normalized = normalizedPhrase(text);
    var matchedAliases = aliasesIn(text);
    var subjectAliases = matchedAliases.filter(function (entry) {
      return entry.concept.indexOf('role_') !== 0;
    });
    var subjectTerms = new Set();
    var roleTerms = new Set();
    var consumedWords = new Set();
    // Preserve specific qualifiers that a broad family alias would erase.
    // A generic power company is insufficient evidence for "backup power".
    var qualifiers = /^(liquid|immersion|backup|grid|gpu|colocation|ethernet|optical)$/;
    normalized.split(' ').forEach(function (word) {
      if (qualifiers.test(word)) subjectTerms.add(word);
    });

    matchedAliases.forEach(function (entry) {
      var isRole = entry.concept.indexOf('role_') === 0;
      var overlapsSubjectAlias =
        isRole &&
        subjectAliases.some(function (subjectAlias) {
          return (' ' + subjectAlias.phrase + ' ').indexOf(' ' + entry.phrase + ' ') !== -1;
        });
      entry.phrase.split(' ').forEach(function (word) {
        consumedWords.add(word);
      });
      if (overlapsSubjectAlias) return;
      (isRole ? roleTerms : subjectTerms).add('concept:' + entry.concept);
    });

    normalized
      .split(' ')
      .filter(Boolean)
      .forEach(function (word) {
        if (consumedWords.has(word) || STOP_WORDS.has(word) || QUERY_FILLER_WORDS.has(word)) return;
        subjectTerms.add(word);
      });

    return {
      subjectTerms: Array.from(subjectTerms),
      roleTerms: Array.from(roleTerms),
      phrase: normalized,
    };
  }

  function parseQuery(query) {
    var source = safeString(query);
    var matches = [];
    var expression = /(-?)"([^"]+)"|([^\s]+)/g;
    var match;
    var excludeNext = false;
    var hasClause = false;

    while ((match = expression.exec(source)) !== null) {
      var isQuoted = match[2] !== undefined;
      var negativePrefix = !!match[1];
      var raw = isQuoted ? match[2] : match[3];
      if (!raw) continue;
      var lower = raw.toLocaleLowerCase();

      if (!isQuoted && lower === 'not') {
        excludeNext = true;
        hasClause = true;
        continue;
      }
      if (!isQuoted && lower === 'exclude') {
        excludeNext = true;
        hasClause = true;
        continue;
      }

      var prefixedExclude = false;
      if (!isQuoted && lower.indexOf('exclude:') === 0) {
        raw = raw.slice(raw.indexOf(':') + 1);
        prefixedExclude = true;
      } else if (!isQuoted && raw.charAt(0) === '-') {
        raw = raw.slice(1);
        prefixedExclude = true;
      } else if (!isQuoted && raw.charAt(0) === '+') {
        raw = raw.slice(1);
      }
      if (!raw) continue;

      var negative = negativePrefix || prefixedExclude || excludeNext;
      if (excludeNext) excludeNext = false;
      var components = queryComponents(raw);
      if (!components.subjectTerms.length && !components.roleTerms.length) continue;
      matches.push({
        raw: raw,
        subjectTerms: components.subjectTerms,
        roleTerms: components.roleTerms,
        negative: negative,
        quoted: isQuoted,
        phrase: isQuoted ? components.phrase : '',
      });
      hasClause = true;
    }

    var positiveMatches = matches.filter(function (entry) {
      return !entry.negative;
    });
    var negativeMatches = matches.filter(function (entry) {
      return entry.negative;
    });
    var plainPositive = queryComponents(
      positiveMatches
        .filter(function (entry) {
          return !entry.quoted;
        })
        .map(function (entry) {
          return entry.raw;
        })
        .join(' '),
    );
    var subjectTerms = plainPositive.subjectTerms.concat(
      positiveMatches
        .filter(function (entry) {
          return entry.quoted;
        })
        .reduce(function (all, entry) {
          return all.concat(entry.subjectTerms);
        }, []),
    );
    var roleTerms = plainPositive.roleTerms.concat(
      positiveMatches
        .filter(function (entry) {
          return entry.quoted;
        })
        .reduce(function (all, entry) {
          return all.concat(entry.roleTerms);
        }, []),
    );
    return {
      positiveTerms: unique(subjectTerms.concat(roleTerms)),
      subjectTerms: unique(subjectTerms),
      roleTerms: unique(roleTerms),
      negativeTerms: unique(
        matches
          .filter(function (entry) {
            return entry.negative;
          })
          .reduce(function (all, entry) {
            return all.concat(entry.subjectTerms, entry.roleTerms);
          }, []),
      ),
      phrases: matches
        .filter(function (entry) {
          return !entry.negative && entry.phrase;
        })
        .map(function (entry) {
          return entry.phrase;
        }),
      literals: unique(
        positiveMatches.reduce(function (all, entry) {
          return all.concat(
            normalizedWords(entry.raw).filter(function (w) {
              return !STOP_WORDS.has(w) && !QUERY_FILLER_WORDS.has(w) && !subjectTerms.includes(w);
            }),
          );
        }, []),
      ),
      positiveClauses: positiveMatches,
      hasPositive: positiveMatches.length > 0,
      hasNegative: negativeMatches.length > 0,
      hasClause: hasClause,
    };
  }

  function unique(values) {
    return Array.from(new Set(values));
  }

  function bm25Score(doc, terms, stats, count, allowedFields) {
    var score = 0;
    var fields = allowedFields || FIELD_NAMES;
    terms.forEach(function (term) {
      FIELD_CONFIG.filter(function (config) {
        return fields.indexOf(config.name) !== -1;
      }).forEach(function (config) {
        var field = doc.fields[config.name];
        var fieldStats = stats[config.name];
        var frequency = field.frequencies.get(term) || 0;
        var df = fieldStats.documentFrequency.get(term) || 0;
        var averageLength = fieldStats.averageLength;
        if (!frequency || !df || !averageLength) return;
        var idf = Math.log(1 + (count - df + 0.5) / (df + 0.5));
        var lengthRatio = field.tokens.length / averageLength;
        var denominator = frequency + K1 * (1 - BM25_B + BM25_B * lengthRatio);
        score += config.weight * idf * ((frequency * (K1 + 1)) / denominator);
      });
    });
    return score;
  }

  function buildActivityStats(docs) {
    var activities = [];
    docs.forEach(function (doc) {
      activities = activities.concat(doc.indexedActivities);
    });
    var fields = {};
    ACTIVITY_FIELD_CONFIG.forEach(function (config) {
      var totalLength = 0;
      var documentFrequency = new Map();
      activities.forEach(function (activity) {
        var indexed = activity[config.name];
        totalLength += indexed.tokens.length;
        indexed.frequencies.forEach(function (_count, term) {
          documentFrequency.set(term, (documentFrequency.get(term) || 0) + 1);
        });
      });
      fields[config.name] = {
        averageLength: activities.length ? totalLength / activities.length : 0,
        documentFrequency: documentFrequency,
      };
    });
    return { activities: activities.length, fields: fields };
  }

  function buildInvertedIndex(docs) {
    var inverted = new Map();
    docs.forEach(function (doc) {
      doc.allTokens.forEach(function (term) {
        if (!inverted.has(term)) inverted.set(term, new Set());
        inverted.get(term).add(doc.tickerKey);
      });
    });
    return inverted;
  }

  function activityBm25Score(activity, subjectTerms, roleTerms, stats) {
    var score = 0;
    var count = stats.activities;
    if (!count) return score;
    var groups = [
      { terms: subjectTerms, names: ['labelField', 'quoteField'] },
      { terms: roleTerms, names: ['roleField'] },
    ];
    groups.forEach(function (group) {
      group.terms.forEach(function (term) {
        ACTIVITY_FIELD_CONFIG.filter(function (config) {
          return group.names.indexOf(config.name) !== -1;
        }).forEach(function (config) {
          var field = activity[config.name];
          var fieldStats = stats.fields[config.name];
          var frequency = field.frequencies.get(term) || 0;
          var df = fieldStats.documentFrequency.get(term) || 0;
          var averageLength = fieldStats.averageLength;
          if (!frequency || !df || !averageLength) return;
          var idf = Math.log(1 + (count - df + 0.5) / (df + 0.5));
          var lengthRatio = field.tokens.length / averageLength;
          var denominator = frequency + K1 * (1 - BM25_B + BM25_B * lengthRatio);
          score += config.weight * idf * ((frequency * (K1 + 1)) / denominator);
        });
      });
    });
    return score;
  }

  function activityMatches(activity, subjectTerms, roleTerms, phrases) {
    for (var i = 0; i < subjectTerms.length; i += 1) {
      if (!activity.subjectTokens.has(subjectTerms[i])) return false;
    }
    for (var j = 0; j < roleTerms.length; j += 1) {
      if (!activity.roleField.frequencies.has(roleTerms[j])) return false;
    }
    for (var k = 0; k < phrases.length; k += 1) {
      var padded = ' ' + phrases[k] + ' ';
      var label = ' ' + normalizedPhrase(activity.labelField.text) + ' ';
      var quote = ' ' + normalizedPhrase(activity.quoteField.text) + ' ';
      if (label.indexOf(padded) === -1 && quote.indexOf(padded) === -1) return false;
    }
    return true;
  }

  function bestActivityMatch(doc, subjectTerms, roleTerms, phrases, activityStats, literalTerms) {
    if (!subjectTerms.length && !roleTerms.length) return null;
    var best = null;
    doc.indexedActivities.forEach(function (activity, index) {
      if (!activityMatches(activity, subjectTerms, roleTerms, phrases)) return;
      var score = activityBm25Score(activity, subjectTerms, roleTerms, activityStats);
      // Synonyms supply recall. Keep literal product words in the scoring
      // pass so "GPUs" ranks GPU evidence above generic semiconductor text.
      if (literalTerms) {
        score += activityBm25Score(activity, literalTerms, [], activityStats);
      }
      // Stable ordering prefers the first source record when scores tie.
      if (!best || score > best.score) best = { activity: activity.source, score: score, index: index };
    });
    return best;
  }

  function compactTicker(value) {
    return safeString(value)
      .trim()
      .toLocaleUpperCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  }

  function hasExactTicker(doc, rawQuery) {
    var compactQuery = compactTicker(rawQuery);
    return !!compactQuery && compactQuery === compactTicker(doc.tickerKey);
  }

  function hasTickerClause(doc, clauses) {
    return clauses.some(function (clause) {
      return hasExactTicker(doc, clause.raw);
    });
  }

  function nonTickerSubjectTerms(doc, parsed) {
    var clauses = parsed.positiveClauses.filter(function (clause) {
      return !hasExactTicker(doc, clause.raw);
    });
    var plain = queryComponents(
      clauses
        .filter(function (clause) {
          return !clause.quoted;
        })
        .map(function (clause) {
          return clause.raw;
        })
        .join(' '),
    );
    var terms = plain.subjectTerms.concat(
      clauses
        .filter(function (clause) {
          return clause.quoted;
        })
        .reduce(function (all, clause) {
          return all.concat(clause.subjectTerms);
        }, []),
    );
    return unique(terms);
  }

  function activityEvidenceScore(doc, parsed, activityStats) {
    var subjectTerms = nonTickerSubjectTerms(doc, parsed);
    return bestActivityMatch(
      doc,
      subjectTerms,
      parsed.roleTerms,
      parsed.phrases,
      activityStats,
      parsed.literals,
    );
  }

  function metadataMatches(doc, terms, roleTerms, phrases) {
    if (!terms.length || roleTerms.length) return false;
    for (var i = 0; i < terms.length; i += 1) {
      if (!doc.metadataTokens.has(terms[i])) return false;
    }
    for (var j = 0; j < phrases.length; j += 1) {
      var paddedPhrase = ' ' + phrases[j] + ' ';
      var hasPhrase = ['ticker', 'name', 'industry'].some(function (field) {
        return (' ' + normalizedPhrase(doc.fields[field].text) + ' ').indexOf(paddedPhrase) !== -1;
      });
      if (!hasPhrase) return false;
    }
    return true;
  }

  function normalizeActivityLabel(label) {
    return normalizedPhrase(label).replace(/\s+/g, ' ').trim();
  }

  function buildActivityGraph(docs) {
    var labelMembers = new Map();
    var tickerToLabels = new Map();
    docs.forEach(function (doc) {
      var seenLabels = new Set();
      var ownLabels = [];
      activityValues({ activities: doc.activities }, 'label').forEach(function (label) {
        var key = normalizeActivityLabel(label);
        if (!key || seenLabels.has(key)) return;
        seenLabels.add(key);
        ownLabels.push(key);
        if (!labelMembers.has(key)) labelMembers.set(key, new Map());
        labelMembers.get(key).set(doc.tickerKey, label);
      });
      tickerToLabels.set(doc.tickerKey, ownLabels);
    });
    return { labelMembers: labelMembers, tickerToLabels: tickerToLabels };
  }

  function buildTextVectors(docs) {
    var documentTerms = docs.map(function (doc) {
      var combined = new Map();
      FIELD_CONFIG.forEach(function (config) {
        var frequencies = doc.fields[config.name].frequencies;
        frequencies.forEach(function (frequency, term) {
          combined.set(term, (combined.get(term) || 0) + frequency * config.weight);
        });
      });
      return combined;
    });
    var docFrequency = new Map();
    documentTerms.forEach(function (terms) {
      terms.forEach(function (_weight, term) {
        docFrequency.set(term, (docFrequency.get(term) || 0) + 1);
      });
    });
    var vectors = documentTerms.map(function (terms) {
      var vector = new Map();
      var squaredNorm = 0;
      terms.forEach(function (termFrequency, term) {
        var df = docFrequency.get(term) || 0;
        var idf = Math.log(1 + (docs.length + 1) / (df + 1));
        var value = Math.log(1 + termFrequency) * idf;
        vector.set(term, value);
        squaredNorm += value * value;
      });
      var norm = Math.sqrt(squaredNorm);
      if (norm)
        vector.forEach(function (value, term) {
          vector.set(term, value / norm);
        });
      return vector;
    });
    return vectors;
  }

  function dot(left, right) {
    var smaller = left.size <= right.size ? left : right;
    var larger = smaller === left ? right : left;
    var total = 0;
    smaller.forEach(function (value, term) {
      total += value * (larger.get(term) || 0);
    });
    return total;
  }

  function centeredGram(vectors) {
    var count = vectors.length;
    var gram = Array.from({ length: count }, function () {
      return Array(count).fill(0);
    });
    var rowMeans = Array(count).fill(0);
    var total = 0;
    for (var i = 0; i < count; i += 1) {
      for (var j = i; j < count; j += 1) {
        var value = dot(vectors[i], vectors[j]);
        gram[i][j] = value;
        gram[j][i] = value;
        rowMeans[i] += value;
        if (j !== i) rowMeans[j] += value;
        total += j === i ? value : value * 2;
      }
    }
    for (var row = 0; row < count; row += 1) rowMeans[row] /= count;
    var grandMean = total / (count * count);
    for (var a = 0; a < count; a += 1) {
      for (var b = 0; b < count; b += 1) {
        gram[a][b] = gram[a][b] - rowMeans[a] - rowMeans[b] + grandMean;
      }
    }
    return gram;
  }

  function vectorNorm(vector) {
    var squared = 0;
    for (var i = 0; i < vector.length; i += 1) squared += vector[i] * vector[i];
    return Math.sqrt(squared);
  }

  function orthogonalize(vector, basis) {
    basis.forEach(function (axis) {
      var projection = 0;
      for (var i = 0; i < vector.length; i += 1) projection += vector[i] * axis[i];
      for (var j = 0; j < vector.length; j += 1) vector[j] -= projection * axis[j];
    });
    return vector;
  }

  function principalAxis(matrix, basis, axisIndex) {
    var size = matrix.length;
    if (!size) return { vector: [], value: 0 };
    var vector = Array.from({ length: size }, function (_unused, index) {
      return (
        Math.sin((index + 1) * (axisIndex + 1) * 1.61803398875) +
        Math.cos((index + 1) * (axisIndex + 2) * 0.75487766625)
      );
    });
    orthogonalize(vector, basis);
    var norm = vectorNorm(vector);
    if (!norm) {
      vector = Array.from({ length: size }, function (_unused, index) {
        return index === axisIndex % size ? 1 : 0;
      });
      orthogonalize(vector, basis);
      norm = vectorNorm(vector);
    }
    if (!norm) return { vector: Array(size).fill(0), value: 0 };
    for (var n = 0; n < size; n += 1) vector[n] /= norm;

    for (var iteration = 0; iteration < 120; iteration += 1) {
      var next = Array(size).fill(0);
      for (var row = 0; row < size; row += 1) {
        for (var column = 0; column < size; column += 1)
          next[row] += matrix[row][column] * vector[column];
      }
      orthogonalize(next, basis);
      var nextNorm = vectorNorm(next);
      if (nextNorm < 1e-12) return { vector: Array(size).fill(0), value: 0 };
      for (var index = 0; index < size; index += 1) next[index] /= nextNorm;
      var difference = 0;
      for (var compare = 0; compare < size; compare += 1) {
        var delta = next[compare] - vector[compare];
        difference += delta * delta;
      }
      vector = next;
      if (difference < 1e-18) break;
    }

    var eigenvalue = 0;
    for (var i = 0; i < size; i += 1) {
      var product = 0;
      for (var j = 0; j < size; j += 1) product += matrix[i][j] * vector[j];
      eigenvalue += vector[i] * product;
    }
    var largestIndex = 0;
    for (var k = 1; k < size; k += 1) {
      if (Math.abs(vector[k]) > Math.abs(vector[largestIndex])) largestIndex = k;
    }
    if (vector[largestIndex] < 0)
      vector = vector.map(function (component) {
        return -component;
      });
    return { vector: vector, value: Math.max(0, eigenvalue) };
  }

  function reduceToMap(docs, dense) {
    var count = docs.length;
    var points = {};
    if (!count) return points;
    if (count === 1) {
      points[docs[0].ticker] = [0.5, 0.5];
      return points;
    }

    var vectors=dense?docs.map(doc=>new Map(dense.get(doc.ticker).entries())):buildTextVectors(docs);
    var gram = centeredGram(vectors);
    var first = principalAxis(gram, [], 0);
    var deflated = gram.map(function (row, i) {
      return row.map(function (value, j) {
        return value - first.value * first.vector[i] * first.vector[j];
      });
    });
    var second = principalAxis(deflated, [first.vector], 1);
    var firstCoordinates = first.vector.map(function (value) {
      return value * Math.sqrt(first.value);
    });
    var secondCoordinates = second.vector.map(function (value) {
      return value * Math.sqrt(second.value);
    });
    var x = normalizeCoordinates(firstCoordinates);
    var y = normalizeCoordinates(secondCoordinates);
    docs.forEach(function (doc, index) {
      points[doc.ticker] = [x[index], y[index]];
    });
    return points;
  }

  function normalizeCoordinates(values) {
    var min = Math.min.apply(Math, values);
    var max = Math.max.apply(Math, values);
    var range = max - min;
    if (!Number.isFinite(range) || range < 1e-12)
      return values.map(function () {
        return 0.5;
      });
    return values.map(function (value) {
      return Math.max(0, Math.min(1, (value - min) / range));
    });
  }

  function AtlasEngine(data, dense) {
    var docs = dedupeDocuments(data);
    var stats = buildFieldStats(docs);
    var activityStats = buildActivityStats(docs);
    var inverted = buildInvertedIndex(docs);
    var byTicker = new Map();
    var byCompactTicker = new Map();
    docs.forEach(function (doc) {
      byTicker.set(doc.tickerKey, doc);
    });
    docs.forEach(function (doc) {
      var compact = compactTicker(doc.tickerKey);
      if (!byCompactTicker.has(compact)) byCompactTicker.set(compact, new Set());
      byCompactTicker.get(compact).add(doc.tickerKey);
    });
    var graph = buildActivityGraph(docs);
    var mapPoints = null;

    function search(query) {
      var parsed = parseQuery(query);
      if (!parsed.hasClause || (!parsed.hasPositive && !parsed.hasNegative)) return [];
      var scored = [];
      var candidateTickers = new Set();
      if (!parsed.hasPositive) {
        docs.forEach(function (doc) {
          candidateTickers.add(doc.tickerKey);
        });
      } else {
        parsed.positiveTerms.forEach(function (term) {
          var matches = inverted.get(term);
          if (matches)
            matches.forEach(function (ticker) {
              candidateTickers.add(ticker);
            });
        });
        parsed.positiveClauses.forEach(function (clause) {
          var matches = byCompactTicker.get(compactTicker(clause.raw));
          if (matches)
            matches.forEach(function (ticker) {
              candidateTickers.add(ticker);
            });
        });
      }

      candidateTickers.forEach(function (ticker) {
        var doc = byTicker.get(ticker);
        if (!doc) return;
        for (var i = 0; i < parsed.negativeTerms.length; i += 1) {
          if (doc.allTokens.has(parsed.negativeTerms[i])) return;
        }
        var tickerHit = hasTickerClause(doc, parsed.positiveClauses);
        var subjectTerms = nonTickerSubjectTerms(doc, parsed);
        var activityMatch = bestActivityMatch(
          doc,
          subjectTerms,
          parsed.roleTerms,
          parsed.phrases,
          activityStats,
          parsed.literals,
        );
        var metadataHit = metadataMatches(doc, subjectTerms, parsed.roleTerms, parsed.phrases);
        if (parsed.hasPositive && !tickerHit && !activityMatch && !metadataHit) return;

        var score = activityMatch ? activityMatch.score : 0;
        if (metadataHit)
          score += bm25Score(doc, subjectTerms, stats, docs.length, ['ticker', 'name', 'industry']);
        if (tickerHit) score += 50;
        if (parsed.hasPositive && score <= 0 && !tickerHit) return;
        scored.push({ doc: doc, score: score });
      });
      scored.sort(function (left, right) {
        return right.score - left.score || left.doc.sourceIndex - right.doc.sourceIndex;
      });
      return scored.map(function (result) {
        return result.doc.ticker;
      });
    }

    function evidence(query, ticker) {
      var doc = byTicker.get(safeString(ticker).trim().toLocaleUpperCase());
      if (!doc) return null;
      var parsed = parseQuery(query);
      if (!parsed.hasPositive || !parsed.positiveClauses.length) return null;
      for (var i = 0; i < parsed.negativeTerms.length; i += 1) {
        if (doc.allTokens.has(parsed.negativeTerms[i])) return null;
      }
      var match = activityEvidenceScore(doc, parsed, activityStats);
      return match ? match.activity : null;
    }

    function map() {
      if (!mapPoints) mapPoints = reduceToMap(docs, dense);
      var copy = {};
      Object.keys(mapPoints).forEach(function (ticker) {
        copy[ticker] = mapPoints[ticker].slice();
      });
      return copy;
    }

    function path(tickerA, tickerB) {
      var start = safeString(tickerA).trim().toLocaleUpperCase();
      var target = safeString(tickerB).trim().toLocaleUpperCase();
      if (!byTicker.has(start) || !byTicker.has(target)) return [];
      if (start === target) return [byTicker.get(start).ticker];

      var previous = new Map();
      var visited = new Set([start]);
      var queue = [start];
      previous.set(start, null);
      while (queue.length) {
        var current = queue.shift();
        var neighborLabels = new Map();
        (graph.tickerToLabels.get(current) || []).forEach(function (labelKey) {
          var members = graph.labelMembers.get(labelKey);
          if (!members) return;
          members.forEach(function (displayLabel, neighbor) {
            if (neighbor === current || visited.has(neighbor)) return;
            var currentLabel = neighborLabels.get(neighbor);
            if (!currentLabel || labelKey.localeCompare(currentLabel.key) < 0) {
              neighborLabels.set(neighbor, { key: labelKey, display: displayLabel });
            }
          });
        });
        var neighbors = Array.from(neighborLabels.keys()).sort(function (left, right) {
          return byTicker.get(left).ticker.localeCompare(byTicker.get(right).ticker);
        });
        for (var index = 0; index < neighbors.length; index += 1) {
          var neighbor = neighbors[index];
          visited.add(neighbor);
          previous.set(neighbor, {
            ticker: current,
            label: neighborLabels.get(neighbor).display,
          });
          if (neighbor === target) {
            var reversePath = [byTicker.get(target).ticker];
            var cursor = target;
            while (cursor !== start) {
              var edge = previous.get(cursor);
              reversePath.push(edge.label, byTicker.get(edge.ticker).ticker);
              cursor = edge.ticker;
            }
            return reversePath.reverse();
          }
          queue.push(neighbor);
        }
      }
      return [];
    }

    return { search: search, map: map, path: path, evidence: evidence };
  }

  root.AtlasEngine = AtlasEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = AtlasEngine;
})(typeof window !== 'undefined' ? window : globalThis);
