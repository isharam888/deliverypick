/* global QUnit */
QUnit.config.autostart = false;

sap.ui.getCore().attachInit(function () {
	"use strict";

	sap.ui.require([
		"com/atg/retso/deliverypick/test/unit/AllTests"
	], function () {
		QUnit.start();
	});
});
