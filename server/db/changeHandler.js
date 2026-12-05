const dbManager = require('../db/dbManager');

/**
 * A change context keeps the mapping file and every touched patch file in
 * memory so a batch only reads/writes each file once.
 */
function createChangeContext() {
    return {
        mappingFile: dbManager.getJsonMappingFile(),
        patchCache: new Map(),
        dirtyPatches: new Set(),
        newBuilds: new Set()
    };
}

function getPatchJson(context, patch) {
    let key = patch.toString();
    if (!context.patchCache.has(key)) {
        let json;
        try {
            json = dbManager.getJsonDBOfPatch(patch);
        } catch (error) {
            json = {};
        }
        context.patchCache.set(key, json);
    }
    return context.patchCache.get(key);
}

function markPatchDirty(context, patch) {
    context.dirtyPatches.add(patch.toString());
}

function commitContext(context) {
    for (let patch of context.dirtyPatches) {
        dbManager.saveJsonDBOfPatch(context.patchCache.get(patch), patch);
    }
    if (context.newBuilds.size > 0) {
        dbManager.addServerPatchesToPatchesFile(Array.from(context.newBuilds));
    }
    dbManager.saveJsonToFile("../mapping.json", context.mappingFile);
}

/**
 * Works out which patches a change touches. This is shared by addNewChange and
 * by the admin preview so both always agree.
 *
 * @returns {{build: any, patchesOfChange: Array, affectedPatches: Array}}
 */
function getPatchesToUpdate(mappingFile, build, cardId, affectedBuilds, build2) {
    let patchesOfChange = mappingFile.cards.hasOwnProperty(cardId)
        ? [...mappingFile.cards[cardId]]
        : [];
    let effectiveBuild = build;

    if (affectedBuilds === "RECENT") {
        if (patchesOfChange.length === 0) {
            throw new Error("Cannot use RECENT: this card has no existing versions.");
        }
        effectiveBuild = patchesOfChange[patchesOfChange.length - 1];
    }

    if (affectedBuilds === "FIRST") {
        if (patchesOfChange.length === 0) {
            throw new Error("Cannot use FIRST: this card has no existing versions.");
        }
        effectiveBuild = patchesOfChange[0];
    }

    if (effectiveBuild === undefined || effectiveBuild === null) {
        throw new Error("A build is required.");
    }

    patchesOfChange = addToSortedArray(patchesOfChange, effectiveBuild);

    let affectedPatches;
    if (affectedBuilds === "ALL_FROM_NOW" || affectedBuilds === "FIRST") {
        affectedPatches = patchesOfChange.filter(
            (patch) => parseInt(patch) >= parseInt(effectiveBuild)
        );
    } else if (affectedBuilds === "ONLY_THIS" || affectedBuilds === "RECENT") {
        affectedPatches = [effectiveBuild];
    } else if (affectedBuilds === "RANGE") {
        if (build2 === undefined || build2 === null) {
            throw new Error("RANGE requires a second build (build2).");
        }
        let build1Num = parseInt(effectiveBuild);
        let build2Num = parseInt(build2);
        let rangeStart = Math.min(build1Num, build2Num);
        let rangeEnd = Math.max(build1Num, build2Num);
        affectedPatches = patchesOfChange.filter((patch) => {
            let patchNum = parseInt(patch);
            return patchNum >= rangeStart && patchNum < rangeEnd;
        });
    } else {
        throw new Error(`Invalid affectedBuilds value: ${affectedBuilds}`);
    }

    return {
        build: effectiveBuild,
        patchesOfChange,
        affectedPatches
    };
}

/**
 * Resolves the golden version of a card, either from the provided goldenId or
 * from the regular card's battlegroundsPremiumDbfId.
 */
function resolveGoldenId(mappingFile, cardId, goldenId, getPatch) {
    if (goldenId !== undefined && goldenId !== null) {
        return goldenId;
    }

    let patchesOfChange = mappingFile.cards[cardId];
    if (!patchesOfChange || patchesOfChange.length === 0) {
        throw new Error("No golden id could be found: the card has no existing versions.");
    }

    let firstPatch = patchesOfChange[0];
    let cardObj = getPatch(firstPatch)[cardId];
    if (!cardObj || !cardObj.hasOwnProperty("battlegroundsPremiumDbfId")) {
        throw new Error("No golden id could be found for this card.");
    }

    return cardObj.battlegroundsPremiumDbfId;
}

/**
 * Applies one change to a context without writing anything yet.
 */
function applyChangeToContext(context, build, cardId, newFields, removedFields = [], areReplacing = false, affectedBuilds = "ALL_FROM_NOW", build2, modifyGolden = false, goldenText, goldenId) {
    let mappingFile = context.mappingFile;
    let plan = getPatchesToUpdate(mappingFile, build, cardId, affectedBuilds, build2);
    let patchesOfChange = plan.patchesOfChange;
    let effectiveBuild = plan.build;
    let affectedPatches = plan.affectedPatches;
    let patchesOfChangeForGolden;
    let resolvedGoldenId;

    if (modifyGolden) {
        resolvedGoldenId = resolveGoldenId(
            mappingFile,
            cardId,
            goldenId,
            (patch) => getPatchJson(context, patch)
        );
        patchesOfChangeForGolden = mappingFile.cards.hasOwnProperty(resolvedGoldenId)
            ? [...mappingFile.cards[resolvedGoldenId]]
            : [];
        patchesOfChangeForGolden = addToSortedArray(patchesOfChangeForGolden, effectiveBuild);
    }

    if (!mappingFile.patches.hasOwnProperty(effectiveBuild)) {
        mappingFile.patches[effectiveBuild] = [];
        context.newBuilds.add(effectiveBuild);
    }

    let cardsAffectedByBuild = addToSortedArray(
        [...mappingFile.patches[effectiveBuild]],
        cardId
    );

    if (modifyGolden) {
        cardsAffectedByBuild = addToSortedArray(cardsAffectedByBuild, resolvedGoldenId);
    }

    let errors = [];
    for (let currentPatch of affectedPatches) {
        try {
            updateFieldsToCurrentCard(
                context,
                currentPatch,
                cardId,
                newFields,
                removedFields,
                areReplacing,
                modifyGolden,
                goldenText,
                resolvedGoldenId
            );
        } catch (error) {
            errors.push({ patch: currentPatch, message: error.message });
            console.error(
                `card id: ${cardId}, current patch: ${currentPatch}, error: ${error.message}`
            );
        }
    }

    mappingFile.cards[cardId] = patchesOfChange;
    mappingFile.patches[effectiveBuild] = cardsAffectedByBuild;
    if (modifyGolden) {
        mappingFile.cards[resolvedGoldenId] = patchesOfChangeForGolden;
    }

    return {
        build: effectiveBuild,
        cardId: cardId,
        goldenId: modifyGolden ? resolvedGoldenId : undefined,
        affectedPatches: affectedPatches,
        errors: errors
    };
}

/**
 * Public entry point used by the existing scripts.
 */
function addNewChange(build, cardId, newFields, removedFields = [], areReplacing = false, affectedBuilds = "ALL_FROM_NOW", build2, modifyGolden = false, goldenText, goldenId) {
    let context = createChangeContext();
    let result = applyChangeToContext(
        context,
        build,
        cardId,
        newFields,
        removedFields,
        areReplacing,
        affectedBuilds,
        build2,
        modifyGolden,
        goldenText,
        goldenId
    );
    commitContext(context);
    return result;
}

/**
 * Batch version. It shares one mapping/patch context across all cards and
 * writes every touched file once at the end. If a card fails, nothing is
 * written, so a batch is all-or-nothing.
 */
function addNewChanges(cardIds, build, newFields, removedFields = [], areReplacing = false, affectedBuilds = "ALL_FROM_NOW", build2, modifyGolden = false, goldenText, goldenId) {
    let context = createChangeContext();
    let results = [];

    for (let cardId of cardIds) {
        let result = applyChangeToContext(
            context,
            build,
            cardId,
            newFields,
            removedFields,
            areReplacing,
            affectedBuilds,
            build2,
            modifyGolden,
            goldenText,
            goldenId
        );
        results.push(result);

        if (result.errors.length > 0) {
            let details = result.errors
                .map((error) => `patch ${error.patch}: ${error.message}`)
                .join("; ");
            throw new Error(`Card ${cardId} failed: ${details}`);
        }
    }

    commitContext(context);
    return results;
}

function addToSortedArray(sortedArray, entry) {
    let includesEntry = sortedArray.some(
        (value) => value == entry || value.toString() === entry.toString()
    );
    if (!includesEntry) {
        sortedArray.push(entry);
        sortedArray = sortedArray.sort((a, b) => a - b);
    }
    return sortedArray;
}

function updateFieldsToCurrentCard(context, currentPatch, cardId, newFields, removedFields, areReplacing, modifyGolden, goldenText, goldenId) {
    let currentDb = getPatchJson(context, currentPatch);
    let previousVersionObj = getPreviousPatchCardObj(context, currentPatch, cardId);
    let goldenVersionObj = {};

    if (!currentDb.hasOwnProperty(cardId)) {
        currentDb[cardId] = previousVersionObj || {};
    }
    let currentVersionObj = currentDb[cardId] || {};

    if (modifyGolden) {
        goldenVersionObj = getGoldenVersionObj(
            context,
            currentDb,
            currentPatch,
            currentVersionObj,
            cardId,
            goldenId
        );
    }

    currentVersionObj = addFieldsToCard(currentVersionObj, newFields, areReplacing);
    currentVersionObj = deleteFieldsToCard(currentVersionObj, removedFields);

    if (modifyGolden) {
        let newFieldsForGolden = transformFieldsToGolden(newFields, goldenText, cardId);
        goldenVersionObj = addFieldsToCard(goldenVersionObj, newFieldsForGolden, false);
        goldenVersionObj = deleteFieldsToCard(goldenVersionObj, removedFields);
        currentDb[goldenId] = goldenVersionObj;
    }

    currentDb[cardId] = currentVersionObj;
    markPatchDirty(context, currentPatch);
}

function getGoldenVersionObj(context, currentDb, currentPatch, regularCardObj, cardId, goldenId) {
    let goldenVersionObj;
    if (currentDb.hasOwnProperty(goldenId)) {
        goldenVersionObj = currentDb[goldenId];
    } else {
        let previousGoldenVersion = getPreviousPatchCardObj(context, currentPatch, goldenId);
        if (Object.keys(previousGoldenVersion).length > 0) {
            goldenVersionObj = previousGoldenVersion;
        } else {
            goldenVersionObj = transformFieldsToGolden(regularCardObj, undefined, cardId);
            goldenVersionObj.dbfId = goldenId;
        }
    }
    return goldenVersionObj;
}

function transformFieldsToGolden(newFields, goldenText, regularCardId) {
    let goldenNewFields = {...newFields};
    goldenNewFields.battlegroundsNormalDbfId = regularCardId;
    for (let field in goldenNewFields) {
        if (field === "attack" || field === "health") {
            goldenNewFields[field] = 2 * goldenNewFields[field];
        }
        if (field === "text" && goldenText !== undefined) {
            goldenNewFields[field] = goldenText;
        }
        if (isNotGoldenField(field)) {
            delete goldenNewFields[field];
        }
    }
    return goldenNewFields;
}

function isNotGoldenField(field) {
    return field === "associatedTribes" || field === "battlegroundsPremiumDbfId" || field === "isBattlegroundsPoolMinion";
}

function addFieldsToCard(card, newFields, areReplacing) {
    if (areReplacing) {
        card = newFields === undefined ? {} : JSON.parse(JSON.stringify(newFields));
    } else {
        if (card === undefined || card === null) {
            card = {};
        }
        if (newFields === undefined || newFields === null) {
            newFields = {};
        }
        for (let field in newFields) {
            card[field] = newFields[field];
        }
    }

    return card;
}

function deleteFieldsToCard(card, removedFields) {
    if (!removedFields) {
        return card;
    }
    for (let field of removedFields) {
        delete card[field];
    }
    return card;
}

function getPreviousPatchCardObj(context, currentPatch, cardId) {
    let currentDb = getPatchJson(context, currentPatch);
    if (currentDb[cardId]) {
        return currentDb[cardId];
    }

    let mappingJson = context.mappingFile;
    let versions = mappingJson.cards.hasOwnProperty(cardId)
        ? mappingJson.cards[cardId]
        : [];
    let previousPatch;
    for (let patch of versions) {
        if (parseInt(patch) >= parseInt(currentPatch)) {
            break;
        }
        previousPatch = patch;
    }

    if (previousPatch === undefined) {
        return {};
    }

    let previousDb = getPatchJson(context, previousPatch);
    let previousCard = previousDb[cardId];
    if (!previousCard) {
        return {};
    }

    // The previous patch may also be modified by this batch, so copy it before
    // using it as the base for the current version.
    return JSON.parse(JSON.stringify(previousCard));
}

module.exports = {
    addNewChange,
    addNewChanges,
    createChangeContext,
    getPatchJson,
    commitContext,
    getPatchesToUpdate,
    resolveGoldenId,
    transformFieldsToGolden
};
