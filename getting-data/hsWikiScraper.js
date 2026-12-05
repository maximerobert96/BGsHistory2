const { JSDOM } = require("jsdom");
const { getJsonFromFile, saveJsonToFile } = require('./blizzApiHandler');
const axios = require('axios');
const { getJsonMappingFile } = require('../server/db/dbManager');
const { comparePatches } = require("./cardsComparer");

const hsWikiApi = axios.create({
    baseURL: "https://hearthstone.wiki.gg/api.php",
    timeout: 5000,
    headers: {
        "User-Agent": "BGsHistory/1.0 (https://github.com/maximerobert96/BGsHistory2 ; maxime.robert.96@gmail.com)"
    }
});

// adapted from axios documentation (https://axios.rest/pages/advanced/retry.html)
hsWikiApi.interceptors.response.use(
    (response) => response,
    async (error) => {
        const config = error.config;

        if(error.response?.status !== 429) return Promise.reject(error);

        config._retryCount = config._retryCount ?? 0;
        if(config._retryCount >= 3) return Promise.reject(error);

        config._retryCount += 1;

        const retryAfterHeader = error.response.headers["retry-after"];
        const waitMs = retryAfterHeader
        ? parseFloat(retryAfterHeader) * 1000
        : 1000;

        await new Promise((resolve) => setTimeout(resolve, waitMs));
        return hsWikiApi(config);
    }
);

 /** gets highest patch number from patches object
  *  */ 
function getLastPatchInPatchObj(patches){
    let buildNumbersStringArray = Object.keys(patches);
    // convert strings to numbers
    let buildNumbers = buildNumbersStringArray.map(Number);
    return Math.max(...buildNumbers);
}

/** appends the new patches to the patches json file
 * @returns the updated patchesObj
 *  */ 
function saveNewPatches(oldPatches, newPatches){
    let updatedPatches = {...oldPatches, ...newPatches};
    saveJsonToFile("../server/patches.json", updatedPatches);
    console.log(`in saveNewPatches: ${Object.keys(updatedPatches).length}`);
    return updatedPatches;
}

/** keep cards that are valid for battlegrounds (filter out other cards) */
function keepBgCards(json){
    let mappingJson = getJsonMappingFile();
    let cardsInMapping = mappingJson.cards;
    return json.filter(card => isValidBgCard(card, cardsInMapping));
}

/** filter to know if the card is valid for BG */
function isValidBgCard(card, cardsInMapping){
    // either it's a card I already have in my mapping file, or we check if it's for BGs
    return cardsInMapping.hasOwnProperty(card.dbfId) || ((card.techLevel || card.set === "BATTLEGROUNDS") && card.type !== "ENCHANTMENT");
}

/** returns the bg cards for a patch from hearthstone json keeping their jsonobject format */
async function getPatch(buildNumber) {
    try {
        let json = await getJsonFromUrl(`https://api.hearthstonejson.com/v1/${buildNumber}/enUS/cards.json`);
        let bgCards = keepBgCards(json);
        return bgCards
    } catch (error) {
        console.error(`Error fetching patch ${buildNumber}: ${error.message}`);
        throw error;
    }
}

function getJsonFromUrl(url){
    return axios.get(url, {responseType: "json"}).then((response) => {
        let json = response.data;
        return json;
    });
}

/** Gets all patch titles from hs wiki Category:Patches (example is patch title "Patch 1.0.0.3140") */
async function fetchAllPatchTitles() {
    let patches = [];
    let cmcontinue = null;

    // get the patches until there are no more category members (basically loads the most patches it can, and if there are leftovers, continues)
    do {
        const params = {
            action: "query",
            list: "categorymembers",
            cmtitle: "Category:Patches",
            cmlimit: "max",
            format: "json",
            ...(cmcontinue && { cmcontinue })
        };

        const response = await hsWikiApi.get("", { params });

        const data = response.data;

        patches.push(...data.query.categorymembers);
        cmcontinue = data.continue?.cmcontinue;

    } while (cmcontinue);

    return patches;
}

/** Takes patch title and returns the build number which is the last part
 * * "Patch 1.0.0.3140" -> "3140"
 * * "Alpha Patch" -> null
 * @returns `string` of the build number or `null` if it doesn't respect the pattern
 */
function extractBuildNumber(title) {
    const match = title.match(/Patch \d+\.\d+\.\d+\.(\d+)/);
    return match ? match[1] : null;
}

/**
 * Compares the build number of a patch with the last patch stored. 
 * @param {string} title 
 * @param {*} lastPatch 
 * @returns `true` if the patch has a higher build number than the last patch stored, and `false` otherwise or if the build number of the patch is not valid.
 */
function isNewerPatch(title, lastPatch) {
    const build = extractBuildNumber(title);
    if (!build) return false;

    return parseInt(build) > parseInt(lastPatch);
}

/**
 * Returns the HTML of a wiki hs page corresponding to the title.
 * @param {string} title 
 * @returns the raw HTML
 */
async function fetchPatchPageHtml(title) {
    const url = `https://hearthstone.wiki.gg/api.php`;
    const response = await axios.get(url, {
        params: {
            action: 'parse',
            page: title,
            format: 'json'
        }
    });

    return response.data.parse?.text['*']; // Raw HTML of the page
}

/**
 * Gets all the new patches not in the patchesObj
 * @param {*} patchesObj
 * @returns object with keys = lastBuildIds and values = patchData
 */
async function getNewPatches(patchesObj) {
    const lastBuild = getLastPatchInPatchObj(patchesObj);
    const allPatches = await fetchAllPatchTitles();

    const filtered = allPatches.filter(patch =>
        isNewerPatch(patch.title, lastBuild)
    );

    const newPatches = {};

    for (const patch of filtered) {
        const patchData = await getPatchFromTitle(patch.title);
        if (patchData && patchData.build) {
            newPatches[patchData.build] = patchData;
        }
    }

    return newPatches;
}

/**
 * Get patch info from a patch title
 * @param {string} title 
 * @returns Patch object with info of the patch
 */
async function getPatchFromTitle(title) {
    
    // Fetch parsed HTML content of the wiki page
    const response = await hsWikiApi.get("", {
        params: {
            action: 'parse',
            page: title,
            format: 'json'
        }
    });

    const html = response.data.parse?.text['*'];
    if (!html) return null;

    const dom = new JSDOM(html);
    const doc = dom.window.document;

    let releaseDate = null;
    let patchNumber = null;
    let build = null;
    let patchNotesUrl = null;

    // Extract infobox data
    const dataElements = doc.querySelectorAll(".pi-item.pi-data.pi-item-spacing.pi-border-color");

    dataElements.forEach(element => {
        const attr = element.getAttribute("data-source");
        const value = element.querySelector(".pi-data-value")?.textContent?.trim();

        switch (attr) {
            case "releaseDate":
                releaseDate = value;
                break;
            case "version":
                patchNumber = value;
                break;
            case "build":
                build = value;
                break;
        }
    });

    // Extract link to official patch notes
    const externalLinks = doc.querySelectorAll(".external.text");
    for (let linkElem of externalLinks) {
        if (linkElem.textContent === "Patch Notes") {
            patchNotesUrl = linkElem.getAttribute("href");
            break;
        }
    }

    // Fallback to the wiki page if the actual patch notes are not found
    const wikiPageUrl = `https://hearthstone.wiki.gg/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
    patchNotesUrl = patchNotesUrl || wikiPageUrl;

    if (!build) return null;

    return {
        patchNotes: patchNotesUrl,
        build,
        releaseDate,
        patchNumber
    };
}


/**
 * Get the title of the patches since the last patch on file
 * @param {string} lastPatch last build number on file
 * @returns `[string]` with titles of patches like "Patch 1.0.0.53251"
 */
async function getTitlesNewPatches(lastPatch) {
    const allPatches = await fetchAllPatchTitles();

    const titlesNewPatches = allPatches.filter(patch =>
        isNewerPatch(patch.title, lastPatch)
    ).map(patch => patch.title);

    return titlesNewPatches;

}

/**
 * 
 * @param {[string]} titles 
 * @returns 
 */
function sortTitlesByBuildNumber(titles) {
    titles.sort((a,b) =>
    {
        return parseInt(extractBuildNumber(a)) - parseInt(extractBuildNumber(b));
    }
        
    );

    return titles;
}

/**
 * Finds and appends patch data to patches.json
 * @param {*} patchesObj 
 * @param {*} title of the patch to find data
 * @returns the updated patchesObj
 */
async function updatePatchJson(patchesObj, title) {

    let newPatch = {};

    const patchData = await getPatchFromTitle(title);
        
    if (patchData && patchData.build) {
        newPatch[patchData.build] = patchData;
    }

    console.log(`in updatePatchJson: ${Object.keys(patchesObj).length}`);

    return saveNewPatches(patchesObj, newPatch);

}


async function downloadManyNewestPatches() {
    let patchesObj = getJsonFromFile("../server/patches.json"); //TODO for later: do I really need to have patchesObj here instead of getting it in the subfunctions?
    let lastPatch = getLastPatchInPatchObj(patchesObj);
    
    let titlesNewPatches = await getTitlesNewPatches(lastPatch);
    let orderedTitles = sortTitlesByBuildNumber(titlesNewPatches);

    let previousPatch = await getPatch(lastPatch); // patchObj for comparison later


    for(let title of orderedTitles) {
        patchesObj = await updatePatchJson(patchesObj, title);
        let patch = extractBuildNumber(title);

        try {
            let currentPatch = await getPatch(patch);
            comparePatches(previousPatch, currentPatch, patch);
            previousPatch = currentPatch;
        } catch (error) {
            console.error(`Error with patch ${patch}, skipping to the next one. ${error}`);
        }

    }

}

downloadManyNewestPatches();
