/*  Production Sheet Automation — InDesign ExtendScript (.jsx)
    - Batch CSV -> place images + fill text frames in a template
    - Export PDF and/or PNG
    - Configurable paths + naming convention
*/

#target "InDesign"

(function () {
    // -----------------------------
    // CONFIG (edit here)
    // -----------------------------
    var CONFIG = {
        templatePath: "C:\\prod\\templates\\production_template.indd",
        csvPath: "C:\\prod\\input\\orders.csv",

        // Number of orders per page in your template
        slotsPerPage: 6,

        // Frame naming convention in InDesign (must exist)
        // Example on page 1:
        // IMG_1_1, ORDER_1_1, SIZE_1_1, COLOR_1_1
        // ... up to slotsPerPage
        framePrefix: {
            img: "IMG_",
            order: "ORDER_",
            size: "SIZE_",
            color: "COLOR_"
        },

        // Outputs
        exportFolder: "C:\\prod\\output",
        exportPDF: true,
        exportPNG: false,

        // PDF preset (optional)
        pdfPresetName: "[High Quality Print]",

        // Cleanup
        removeTrailingEmptyPages: true,

        // Logging
        logToFile: true,
        logFilePath: "C:\\prod\\output\\generation_log.txt"
    };

    // -----------------------------
    // Utils
    // -----------------------------
    function log(msg) {
        $.writeln(msg);
        if (!CONFIG.logToFile) return;
        try {
            var f = new File(CONFIG.logFilePath);
            f.encoding = "UTF-8";
            f.open("a");
            f.writeln("[" + (new Date()).toISOString() + "] " + msg);
            f.close();
        } catch (e) {}
    }

    function ensureFolder(path) {
        var folder = new Folder(path);
        if (!folder.exists) folder.create();
        return folder;
    }

    function trim(s) {
        return (s || "").replace(/^\s+|\s+$/g, "");
    }

    // Minimal CSV parser (simple comma-separated fields)
    function parseCSV(text) {
        var lines = text.split(/\r\n|\n|\r/);
        var rows = [];
        for (var i = 0; i < lines.length; i++) {
            var line = trim(lines[i]);
            if (!line) continue;
            line = line.replace(/^\uFEFF/, ""); // strip BOM
            var cols = line.split(",");
            for (var c = 0; c < cols.length; c++) cols[c] = trim(cols[c]);
            rows.push(cols);
        }
        return rows;
    }

    function readCSV(filePath) {
        var f = new File(filePath);
        if (!f.exists) throw new Error("CSV not found: " + filePath);
        f.encoding = "UTF-8";
        f.open("r");
        var text = f.read();
        f.close();

        var rows = parseCSV(text);
        if (rows.length < 2) throw new Error("CSV is empty or missing data.");

        var header = rows[0];
        var map = {};
        for (var i = 0; i < header.length; i++) map[header[i]] = i;

        function idx(name) {
            if (map[name] === undefined) throw new Error("Missing CSV column: " + name);
            return map[name];
        }

        var out = [];
        for (var r = 1; r < rows.length; r++) {
            var row = rows[r];
            out.push({
                order_id: row[idx("order_id")] || "",
                size: row[idx("size")] || "",
                color: row[idx("color")] || "",
                image_path: row[idx("image_path")] || ""
            });
        }
        return out;
    }

    function getItemByName(doc, name) {
        var item = doc.pageItems.itemByName(name);
        if (item && item.isValid) return item;
        return null;
    }

    function setTextFrameContents(doc, frameName, value) {
        var tf = getItemByName(doc, frameName);
        if (!tf) {
            log("WARN: Text frame not found: " + frameName);
            return;
        }
        try {
            if (tf.hasOwnProperty("contents")) tf.contents = value;
            else if (tf.texts && tf.texts.length > 0) tf.texts[0].contents = value;
            else log("WARN: Cannot write into: " + frameName);
        } catch (e) {
            log("WARN: Text write error " + frameName + " -> " + e);
        }
    }

    function placeImageIntoFrame(doc, frameName, imagePath) {
        var frame = getItemByName(doc, frameName);
        if (!frame) {
            log("WARN: Image frame not found: " + frameName);
            return;
        }
        var imgFile = new File(imagePath);
        if (!imgFile.exists) {
            log("WARN: Image not found: " + imagePath);
            return;
        }
        try {
            // Remove existing graphics if any
            try {
                if (frame.graphics && frame.graphics.length > 0) {
                    for (var g = frame.graphics.length - 1; g >= 0; g--) {
                        frame.graphics[g].remove();
                    }
                }
            } catch (_) {}

            frame.place(imgFile);

            // Fit
            try {
                frame.fit(FitOptions.FILL_PROPORTIONALLY);
                frame.fit(FitOptions.CENTER_CONTENT);
            } catch (_) {}
        } catch (e) {
            log("WARN: Image placement error " + frameName + " -> " + e);
        }
    }

    function addPagesIfNeeded(doc, neededPages) {
        while (doc.pages.length < neededPages) {
            doc.pages.add(LocationOptions.AT_END);
        }
    }

    function exportPDF(doc, outPath) {
        var outFile = new File(outPath);
        try {
            var preset = null;
            try {
                preset = app.pdfExportPresets.itemByName(CONFIG.pdfPresetName);
                if (!preset.isValid) preset = null;
            } catch (_) {
                preset = null;
            }

            if (preset) doc.exportFile(ExportFormat.PDF_TYPE, outFile, false, preset);
            else doc.exportFile(ExportFormat.PDF_TYPE, outFile);

            log("OK: PDF export -> " + outPath);
        } catch (e) {
            log("ERR: PDF export -> " + e);
        }
    }

    function exportPNGs(doc, outFolder) {
        try {
            var folder = new Folder(outFolder);
            if (!folder.exists) folder.create();

            app.pngExportPreferences.pngQuality = PNGQualityEnum.HIGH;
            app.pngExportPreferences.pngExportRange = PNGExportRangeEnum.EXPORT_ALL;

            var outFile = new File(folder.fsName + "\\sheets.png");
            doc.exportFile(ExportFormat.PNG_FORMAT, outFile);
            log("OK: PNG export -> " + folder.fsName);
        } catch (e) {
            log("ERR: PNG export -> " + e);
        }
    }

    function removeEmptyTrailingPages(doc, slotsPerPage, totalOrders) {
        var needed = Math.ceil(totalOrders / slotsPerPage);
        while (doc.pages.length > needed) {
            try { doc.pages[-1].remove(); }
            catch (e) { break; }
        }
    }

    // -----------------------------
    // MAIN
    // -----------------------------
    try {
        ensureFolder(CONFIG.exportFolder);

        log("=== START generation ===");
        log("Template: " + CONFIG.templatePath);
        log("CSV: " + CONFIG.csvPath);

        var orders = readCSV(CONFIG.csvPath);
        log("Orders count: " + orders.length);

        var templateFile = new File(CONFIG.templatePath);
        if (!templateFile.exists) throw new Error("Template not found: " + CONFIG.templatePath);

        var doc = app.open(templateFile, false);

        var neededPages = Math.ceil(orders.length / CONFIG.slotsPerPage);
        addPagesIfNeeded(doc, neededPages);

        for (var i = 0; i < orders.length; i++) {
            var pageIndex = Math.floor(i / CONFIG.slotsPerPage); // 0-based
            var slotIndex = (i % CONFIG.slotsPerPage) + 1;       // 1..slotsPerPage
            var o = orders[i];

            // Naming convention: PREFIX + slot + "_" + page
            // Example: IMG_3_2 means slot 3 on page 2
            var pageNum = pageIndex + 1;

            var imgName   = CONFIG.framePrefix.img   + slotIndex + "_" + pageNum;
            var orderName = CONFIG.framePrefix.order + slotIndex + "_" + pageNum;
            var sizeName  = CONFIG.framePrefix.size  + slotIndex + "_" + pageNum;
            var colorName = CONFIG.framePrefix.color + slotIndex + "_" + pageNum;

            placeImageIntoFrame(doc, imgName, o.image_path);
            setTextFrameContents(doc, orderName, o.order_id);
            setTextFrameContents(doc, sizeName, o.size);
            setTextFrameContents(doc, colorName, o.color);

            log("Filled: " + o.order_id + " -> page " + pageNum + " slot " + slotIndex);
        }

        if (CONFIG.removeTrailingEmptyPages) {
            removeEmptyTrailingPages(doc, CONFIG.slotsPerPage, orders.length);
        }

        var stamp = (new Date()).toISOString().replace(/[:.]/g, "-");
        var outPDF = CONFIG.exportFolder + "\\production_sheets_" + stamp + ".pdf";
        var outPNGFolder = CONFIG.exportFolder + "\\png_" + stamp;

        if (CONFIG.exportPDF) exportPDF(doc, outPDF);
        if (CONFIG.exportPNG) exportPNGs(doc, outPNGFolder);

        doc.close(SaveOptions.NO);
        log("=== DONE ===");

        alert("Done.\nOutput: " + CONFIG.exportFolder);

    } catch (e) {
        alert("Error: " + e);
        try { log("FATAL: " + e); } catch (_) {}
    }
})();
