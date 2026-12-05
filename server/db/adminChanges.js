const fs = require("fs-extra");
const dbManager = require("./dbManager");
const {
    addNewChanges,
    getPatchesToUpdate,
    resolveGoldenId
} = require("./changeHandler");

const UPCOMING_BUILD = dbManager.UPCOMING_BUILD;
const AFFECTED_BUILDS = ["ALL_FROM_NOW", "ONLY_THIS", "RANGE", "FIRST", "RECENT"];
const ACTIVE_FLAGS = {
    hero: "battlegroundsHero",
    minion: "isBattlegroundsPoolMinion",
    spell: "isBattlegroundsPoolSpell",
    trinket: "isBattlegroundsTrinket"
};
const MAX_CACHED_INDEXES = 5;
const MAX_BATCH_SIZE = 5000;
const indexCache = new Map();

function invalidateCache() {
    indexCache.clear();
}

function resolveBuild(build) {
    if (build === undefined || build === null || build === "") {
        throw new Error("A build is required.");
    }
    if (typeof build === "string") {
        let lower = build.toLowerCase();
        if (lower === "latest" || lower === "upcoming") {
            return parseInt(dbManager.resolvePatchId(lower));
        }
    }
    let parsed = parseInt(build);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid build: ${build}`);
    }
    return parsed;
}

function listBuilds() {
    let mapping = dbManager.getJsonMappingFile();
    let patches = dbManager.getJsonFromFile("../patches.json");
    let realBuilds = Object.keys(mapping.patches)
        .map((build) => parseInt(build))
        .filter((build) => build < UPCOMING_BUILD)
        .sort((a, b) => b - a);

    let builds = [{
        value: UPCOMING_BUILD,
        label: "Upcoming",
        isUpcoming: true,
        serverSide: true,
        patchNumber: "Upcoming",
        releaseDate: ""
    }];

    for (let build of realBuilds) {
        let patchInfo = patches[build] || {};
        builds.push({
            value: build,
            label: patchInfo.patchNumber ? `${build} — ${patchInfo.patchNumber}` : `${build}`,
            isUpcoming: false,
            serverSide: !!patchInfo.serverSide,
            patchNumber: patchInfo.patchNumber || "",
            releaseDate: patchInfo.releaseDate || ""
        });
    }

    return builds;
}

function readPatchWithCache(patchCache, patch) {
    let key = patch.toString();
    if (!patchCache.has(key)) {
        let json;
        try {
            json = dbManager.getJsonDBOfPatch(patch);
        } catch (error) {
            json = {};
        }
        patchCache.set(key, json);
    }
    return patchCache.get(key);
}

function resolveCardVersion(versions, cardId, build, readPatch) {
    for (let i = versions.length - 1; i >= 0; i--) {
        let version = versions[i];
        if (parseInt(version) > build) {
            continue;
        }
        let card = readPatch(version)[cardId];
        if (card) {
            return {card, version};
        }
    }
    return null;
}

/**
 * Resolves every card to the version that is current at the requested build.
 * Results are cached with a small LRU because the admin search is called often.
 */
function getCardIndex(build) {
    let resolvedBuild = resolveBuild(build);
    let cacheKey = resolvedBuild.toString();

    if (indexCache.has(cacheKey)) {
        let cached = indexCache.get(cacheKey);
        indexCache.delete(cacheKey);
        indexCache.set(cacheKey, cached);
        return cached;
    }

    let mapping = dbManager.getJsonMappingFile();
    let patchCache = new Map();
    let entries = [];
    let readPatch = (patch) => readPatchWithCache(patchCache, patch);

    for (let cardId in mapping.cards) {
        let versions = mapping.cards[cardId];
        let resolved = resolveCardVersion(versions, cardId, resolvedBuild, readPatch);
        if (!resolved) {
            continue;
        }

        let card = resolved.card;
        let version = resolved.version;
        let imageVersion = version;
        if (dbManager.isUpcomingPatch(version)) {
            let previousVersion = versions
                .filter((patch) => parseInt(patch) < UPCOMING_BUILD)
                .pop();
            imageVersion = previousVersion;
        }

        entries.push({
            dbfId: parseInt(card.dbfId !== undefined ? card.dbfId : cardId),
            name: card.name || "",
            type: card.type,
            techLevel: card.techLevel,
            associatedTribes: card.associatedTribes,
            version: version,
            imageVersion: imageVersion,
            hasGolden: card.hasOwnProperty("battlegroundsPremiumDbfId") || card.hasOwnProperty("battlegroundsNormalDbfId"),
            isBattlegroundsPoolMinion: !!card.isBattlegroundsPoolMinion,
            battlegroundsHero: !!card.battlegroundsHero,
            isBattlegroundsPoolSpell: !!card.isBattlegroundsPoolSpell,
            isBattlegroundsTrinket: !!card.isBattlegroundsTrinket,
            card: card
        });
    }

    indexCache.set(cacheKey, entries);
    while (indexCache.size > MAX_CACHED_INDEXES) {
        indexCache.delete(indexCache.keys().next().value);
    }

    return entries;
}

function parseMaybeJson(value) {
    if (typeof value !== "string") {
        return value;
    }
    let trimmed = value.trim();
    if (trimmed === "") {
        return value;
    }
    try {
        return JSON.parse(trimmed);
    } catch (error) {
        return value;
    }
}

function normalizeFilters(filters = {}) {
    let normalized = {};
    if (filters.q !== undefined && filters.q !== null && filters.q.toString().trim() !== "") {
        normalized.q = filters.q.toString().trim();
    }
    if (filters.type) {
        normalized.type = filters.type.toString();
    }
    if (filters.tribe) {
        normalized.tribe = filters.tribe.toString();
    }
    if (filters.techLevel !== undefined && filters.techLevel !== null && filters.techLevel !== "") {
        normalized.techLevel = parseInt(filters.techLevel);
    }
    if (filters.active) {
        normalized.active = filters.active.toString();
    }
    if (filters.hasField) {
        normalized.hasField = filters.hasField.toString();
    }
    if (filters.field) {
        normalized.field = filters.field.toString();
        normalized.value = parseMaybeJson(filters.value);
    }
    return normalized;
}

function valuesEqual(left, right) {
    if (left === undefined) {
        return false;
    }
    if (left !== null && right !== null && (typeof left === "object" || typeof right === "object")) {
        return JSON.stringify(left) === JSON.stringify(right);
    }
    return String(left) === String(right);
}

function matchesFilters(entry, filters) {
    if (filters.q) {
        let query = filters.q.toLowerCase();
        let dbfId = entry.dbfId.toString();
        let name = entry.name.toLowerCase();
        if (!(dbfId === query || dbfId.includes(query) || name.includes(query))) {
            return false;
        }
    }
    if (filters.type && entry.type !== filters.type) {
        return false;
    }
    if (filters.tribe) {
        let tribes = entry.associatedTribes || [];
        if (!tribes.includes(filters.tribe)) {
            return false;
        }
    }
    if (filters.techLevel !== undefined && !Number.isNaN(filters.techLevel)) {
        if (parseInt(entry.techLevel) !== filters.techLevel) {
            return false;
        }
    }
    if (filters.active) {
        let flag = ACTIVE_FLAGS[filters.active];
        if (!flag || !entry[flag]) {
            return false;
        }
    }
    if (filters.hasField && !entry.card.hasOwnProperty(filters.hasField)) {
        return false;
    }
    if (filters.field && !valuesEqual(entry.card[filters.field], filters.value)) {
        return false;
    }
    return true;
}

function relevance(entry, query) {
    if (!query) {
        return 0;
    }
    let lower = query.toLowerCase();
    if (entry.dbfId.toString() === lower) {
        return 0;
    }
    if (entry.name.toLowerCase().startsWith(lower)) {
        return 1;
    }
    if (entry.dbfId.toString().startsWith(lower)) {
        return 2;
    }
    return 3;
}

function toSearchItem(entry) {
    return {
        dbfId: entry.dbfId,
        name: entry.name,
        type: entry.type,
        techLevel: entry.techLevel,
        associatedTribes: entry.associatedTribes,
        version: entry.version,
        imageVersion: entry.imageVersion,
        hasGolden: entry.hasGolden,
        isBattlegroundsPoolMinion: entry.isBattlegroundsPoolMinion,
        battlegroundsHero: entry.battlegroundsHero,
        isBattlegroundsPoolSpell: entry.isBattlegroundsPoolSpell,
        isBattlegroundsTrinket: entry.isBattlegroundsTrinket
    };
}

function searchCards({build, filters, limit = 50, offset = 0}) {
    let normalizedFilters = normalizeFilters(filters);
    let entries = getCardIndex(build).filter((entry) => matchesFilters(entry, normalizedFilters));

    entries.sort((left, right) => {
        let relevanceDifference = relevance(left, normalizedFilters.q) - relevance(right, normalizedFilters.q);
        return relevanceDifference !== 0
            ? relevanceDifference
            : left.name.localeCompare(right.name);
    });

    let parsedLimit = Math.min(Math.max(parseInt(limit) || 50, 1), 200);
    let parsedOffset = Math.max(parseInt(offset) || 0, 0);
    return {
        total: entries.length,
        limit: parsedLimit,
        offset: parsedOffset,
        items: entries.slice(parsedOffset, parsedOffset + parsedLimit).map(toSearchItem)
    };
}

function selectCardIds({build, filters}) {
    let normalizedFilters = normalizeFilters(filters);
    let entries = getCardIndex(build).filter((entry) => matchesFilters(entry, normalizedFilters));
    return {
        total: entries.length,
        cardIds: entries.map((entry) => entry.dbfId)
    };
}

function getCardDetails(dbfId, build) {
    let parsedId = parseInt(dbfId);
    let entry = getCardIndex(build).find((card) => card.dbfId === parsedId);
    if (!entry) {
        return {
            found: false,
            dbfId: parsedId
        };
    }

    let mapping = dbManager.getJsonMappingFile();
    let card = JSON.parse(JSON.stringify(entry.card));
    card.version = entry.version;
    if (entry.imageVersion !== undefined) {
        card.imageVersion = entry.imageVersion;
    }

    return {
        found: true,
        dbfId: entry.dbfId,
        name: entry.name,
        card: card,
        version: entry.version,
        imageVersion: entry.imageVersion,
        versions: mapping.cards[entry.dbfId] || []
    };
}

function normalizeCardIds(cardIds) {
    if (!Array.isArray(cardIds) || cardIds.length === 0) {
        throw new Error("At least one card id is required.");
    }
    let uniqueIds = [];
    for (let cardId of cardIds) {
        let parsed = parseInt(cardId);
        if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error(`Invalid card id: ${cardId}`);
        }
        if (!uniqueIds.includes(parsed)) {
            uniqueIds.push(parsed);
        }
    }
    if (uniqueIds.length > MAX_BATCH_SIZE) {
        throw new Error(`A batch can contain at most ${MAX_BATCH_SIZE} cards.`);
    }
    return uniqueIds;
}

function normalizeNewFields(newFields) {
    if (newFields === undefined || newFields === null || newFields === "") {
        return undefined;
    }
    if (typeof newFields === "string") {
        try {
            newFields = JSON.parse(newFields);
        } catch (error) {
            throw new Error("newFields must be valid JSON.");
        }
    }
    if (Array.isArray(newFields) || typeof newFields !== "object") {
        throw new Error("newFields must be an object.");
    }
    return newFields;
}

function normalizeRemovedFields(removedFields) {
    if (removedFields === undefined || removedFields === null || removedFields === "") {
        return [];
    }
    if (typeof removedFields === "string") {
        try {
            removedFields = JSON.parse(removedFields);
        } catch (error) {
            removedFields = [removedFields];
        }
    }
    if (!Array.isArray(removedFields)) {
        throw new Error("removedFields must be an array of field names.");
    }
    return removedFields.map((field) => field.toString()).filter((field) => field.trim() !== "");
}

function validateChangePayload(payload) {
    if (!payload || typeof payload !== "object") {
        throw new Error("Invalid request body.");
    }

    let cardIds = normalizeCardIds(payload.cardIds);
    let build = resolveBuild(payload.build);
    let newFields = normalizeNewFields(payload.newFields);
    let removedFields = normalizeRemovedFields(payload.removedFields);
    let areReplacing = !!payload.areReplacing;
    let affectedBuilds = payload.affectedBuilds || "ALL_FROM_NOW";
    let build2;
    let modifyGolden = !!payload.modifyGolden;
    let goldenText = payload.goldenText === "" || payload.goldenText === null ? undefined : payload.goldenText;
    let goldenId;

    if (!AFFECTED_BUILDS.includes(affectedBuilds)) {
        throw new Error(`Invalid affectedBuilds value: ${affectedBuilds}`);
    }

    if (payload.build2 !== undefined && payload.build2 !== null && payload.build2 !== "") {
        build2 = resolveBuild(payload.build2);
    }
    if (affectedBuilds === "RANGE" && build2 === undefined) {
        throw new Error("RANGE requires a second build (build2).");
    }

    if (payload.goldenId !== undefined && payload.goldenId !== null && payload.goldenId !== "") {
        goldenId = parseInt(payload.goldenId);
        if (!Number.isFinite(goldenId) || goldenId <= 0) {
            throw new Error(`Invalid goldenId: ${payload.goldenId}`);
        }
    }

    if (areReplacing && cardIds.length > 1) {
        throw new Error("Replace mode can only be used with a single card.");
    }
    if (areReplacing && (!newFields || Object.keys(newFields).length === 0)) {
        throw new Error("Replace mode requires a full card object.");
    }
    let hasNewFields = newFields && Object.keys(newFields).length > 0;
    if (!areReplacing && !hasNewFields && removedFields.length === 0 && !modifyGolden) {
        throw new Error("Nothing to change: add a field, remove a field, or modify the golden version.");
    }

    return {
        cardIds,
        build,
        newFields,
        removedFields,
        areReplacing,
        affectedBuilds,
        build2,
        modifyGolden,
        goldenText,
        goldenId
    };
}

function previewChanges(payload) {
    let validated = validateChangePayload(payload);
    let mapping = dbManager.getJsonMappingFile();
    let patchCache = new Map();
    let getPatch = (patch) => readPatchWithCache(patchCache, patch);
    let cards = [];
    let patchIds = new Set();

    for (let cardId of validated.cardIds) {
        try {
            let plan = getPatchesToUpdate(
                mapping,
                validated.build,
                cardId,
                validated.affectedBuilds,
                validated.build2
            );

            if (plan.affectedPatches.length === 0) {
                throw new Error("This change affects no patches.");
            }

            if (!mapping.cards.hasOwnProperty(cardId) && !validated.areReplacing) {
                throw new Error("This card is not in the database yet. Use replace mode to create it.");
            }

            let goldenId;
            if (validated.modifyGolden) {
                goldenId = resolveGoldenId(mapping, cardId, validated.goldenId, getPatch);
            }

            let entry = getCardIndex(validated.build).find((card) => card.dbfId === cardId);
            for (let patch of plan.affectedPatches) {
                patchIds.add(parseInt(patch));
            }
            cards.push({
                cardId: cardId,
                name: entry ? entry.name : null,
                effectiveBuild: parseInt(plan.build),
                patches: plan.affectedPatches.map((patch) => parseInt(patch)),
                goldenId: goldenId,
                error: null
            });
        } catch (error) {
            cards.push({
                cardId: cardId,
                name: null,
                error: error.message
            });
        }
    }

    let errors = cards.filter((card) => card.error);
    let effectiveBuilds = Array.from(new Set(cards
        .filter((card) => !card.error)
        .map((card) => card.effectiveBuild)));
    return {
        cards: cards,
        patchIds: Array.from(patchIds).sort((a, b) => a - b),
        effectiveBuilds: effectiveBuilds,
        summary: {
            requested: validated.cardIds.length,
            errors: errors.length,
            affectedCards: cards.length - errors.length,
            affectedPatches: patchIds.size
        }
    };
}

function applyChanges(payload) {
    let validated = validateChangePayload(payload);
    let preview = previewChanges(payload);
    if (preview.summary.errors > 0) {
        let errors = preview.cards
            .filter((card) => card.error)
            .map((card) => `card ${card.cardId}: ${card.error}`)
            .join("; ");
        throw new Error(errors);
    }

    let results = addNewChanges(
        validated.cardIds,
        validated.build,
        validated.newFields,
        validated.removedFields,
        validated.areReplacing,
        validated.affectedBuilds,
        validated.build2,
        validated.modifyGolden,
        validated.goldenText,
        validated.goldenId
    );
    invalidateCache();

    return {
        results: results,
        patchIds: preview.patchIds,
        effectiveBuilds: preview.effectiveBuilds
    };
}

function refreshOptimized({builds}) {
    let optimizerFilesUpdater = require("./optimization/optimizationFilesUpdater");
    if (!Array.isArray(builds) || builds.length === 0) {
        throw new Error("At least one build is required.");
    }

    let results = [];
    for (let build of builds) {
        let parsed = resolveBuild(build);
        if (parsed >= UPCOMING_BUILD) {
            results.push({build: parsed, error: "The upcoming build is served live and does not need optimization."});
            continue;
        }
        try {
            optimizerFilesUpdater.updateActiveCardsForPatch(parsed);
            optimizerFilesUpdater.updateCardChangesForPatch(parsed);
            results.push({build: parsed, ok: true});
        } catch (error) {
            results.push({build: parsed, error: error.message});
        }
    }
    return results;
}

function moveDirectoryIfExists(source, destination) {
    if (!fs.existsSync(source)) {
        return false;
    }
    if (fs.existsSync(destination)) {
        return false;
    }
    fs.moveSync(source, destination, {overwrite: false});
    return true;
}

function finalizeUpcoming(payload) {
    if (!payload || payload.build === undefined || payload.build === null || payload.build === "") {
        throw new Error("A target build is required.");
    }

    let targetBuild = parseInt(payload.build);
    if (!Number.isFinite(targetBuild) || targetBuild <= 0) {
        throw new Error(`Invalid target build: ${payload.build}`);
    }
    if (targetBuild === UPCOMING_BUILD) {
        throw new Error("The target build cannot be the reserved upcoming build.");
    }

    let mapping = dbManager.getJsonMappingFile();
    let patches = dbManager.getJsonFromFile("../patches.json");
    let latestRealBuild = parseInt(dbManager.getMostRecentPatch());

    if (!mapping.patches.hasOwnProperty(UPCOMING_BUILD)) {
        throw new Error("There are no upcoming changes to finalize.");
    }
    if (targetBuild <= latestRealBuild) {
        throw new Error(`The target build must be newer than the latest real build (${latestRealBuild}).`);
    }
    if (mapping.patches.hasOwnProperty(targetBuild) ||
        patches.hasOwnProperty(targetBuild) ||
        fs.existsSync(dbManager.absolutePath(`../patches/enUS/${targetBuild}.json`))) {
        throw new Error(`Build ${targetBuild} already exists.`);
    }

    let warnings = [];
    let cardsUpdated = 0;
    for (let cardId in mapping.cards) {
        let versions = mapping.cards[cardId];
        if (versions.some((patch) => parseInt(patch) === UPCOMING_BUILD)) {
            let newVersions = Array.from(new Set(versions.map((patch) => {
                return parseInt(patch) === UPCOMING_BUILD ? targetBuild : patch;
            })));
            newVersions.sort((a, b) => parseInt(a) - parseInt(b));
            mapping.cards[cardId] = newVersions;
            cardsUpdated++;
        }
    }

    mapping.patches[targetBuild] = mapping.patches[UPCOMING_BUILD];
    delete mapping.patches[UPCOMING_BUILD];
    let sortedPatches = {};
    Object.keys(mapping.patches)
        .map((patch) => parseInt(patch))
        .sort((a, b) => a - b)
        .forEach((patch) => {
            sortedPatches[patch] = mapping.patches[patch];
        });
    mapping.patches = sortedPatches;

    let upcomingPatchFile = dbManager.absolutePath(`../patches/enUS/${UPCOMING_BUILD}.json`);
    let targetPatchFile = dbManager.absolutePath(`../patches/enUS/${targetBuild}.json`);
    if (fs.existsSync(upcomingPatchFile)) {
        fs.moveSync(upcomingPatchFile, targetPatchFile, {overwrite: false});
    } else {
        dbManager.saveJsonDBOfPatch({}, targetBuild);
    }

    let upcomingPatchInfo = patches[UPCOMING_BUILD] || {};
    delete patches[UPCOMING_BUILD];
    patches[targetBuild] = {
        ...upcomingPatchInfo,
        build: targetBuild,
        serverSide: true
    };
    dbManager.saveJsonToFile("../patches.json", patches);
    dbManager.saveJsonToFile("../mapping.json", mapping);

    let imageRoot = dbManager.absolutePath("../../client/public/cards");
    if (fs.existsSync(imageRoot)) {
        for (let locale of fs.readdirSync(imageRoot)) {
            let source = `${imageRoot}/${locale}/${UPCOMING_BUILD}`;
            let destination = `${imageRoot}/${locale}/${targetBuild}`;
            if (moveDirectoryIfExists(source, destination)) {
                warnings.push(`Moved images for ${locale}.`);
            }
        }
    }

    let placeholderRoot = dbManager.absolutePath("../../client/public/placeholder");
    if (fs.existsSync(placeholderRoot)) {
        for (let locale of fs.readdirSync(placeholderRoot)) {
            let source = `${placeholderRoot}/${locale}/${UPCOMING_BUILD}`;
            let destination = `${placeholderRoot}/${locale}/${targetBuild}`;
            if (moveDirectoryIfExists(source, destination)) {
                warnings.push(`Moved placeholder images for ${locale}.`);
            }
        }
    }

    try {
        let optimizerFilesUpdater = require("./optimization/optimizationFilesUpdater");
        optimizerFilesUpdater.updateActiveCardsForPatch(targetBuild);
        optimizerFilesUpdater.updateCardChangesForPatch(targetBuild);
    } catch (error) {
        warnings.push(`Could not refresh optimized views: ${error.message}`);
    }

    invalidateCache();
    return {
        build: targetBuild,
        cardsUpdated: cardsUpdated,
        warnings: warnings
    };
}

module.exports = {
    UPCOMING_BUILD,
    invalidateCache,
    listBuilds,
    getCardIndex,
    searchCards,
    selectCardIds,
    getCardDetails,
    previewChanges,
    applyChanges,
    refreshOptimized,
    finalizeUpcoming
};
