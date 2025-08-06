sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/m/MessageBox",
    "sap/ui/core/Element",
    "sap/m/MessageToast",
    "sap/ui/core/Fragment",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator"
], (Controller, MessageBox) => {
    "use strict";

    var prefixId;
    var oScanResultText;
    var pickingStat;
    var pgiStatus;

    return Controller.extend("com.atg.retso.deliverypick.controller.mainView", {
        onInit() {
            var that = this;
            const oModel = new sap.ui.model.json.JSONModel({
                lastScanned: "",
                items: [],
                selectedDelivery: { VBELN: "", PGISTATUS: "" },
                deliveryItems: [],
                pickedCount: 0,
                totalCount: 0,
                pickingStatus: "",
                isFullyPicked: false,
                deliHdr: [],
                deliHdrData: "",

            });
            this.getView().setModel(oModel, "deliveryModel");

            //oData data model
            const oDeliveryModel = this.getView().getModel("deliveryModel");
            const oModeldt = this.getOwnerComponent().getModel();
            oModeldt.read("/VL_SH_H_VMVLA_SHP_ODATA", {
                success: (oData) => {
                    const aDeliveries = oData.results.map(header => ({
                        VBELN: header.VBELN
                    }));

                    oDeliveryModel.setProperty("/deliHdr", aDeliveries);
                    console.log("delivery header list: ", aDeliveries);
                }, error(oError) {
                    sap.m.MessageBox.error("Faild to load delivery items");
                    console.log("Faild to load delivery items: ", oError);
                }
            })
        },
        //Call value help
        onValueHelpRequest: function () {
            if (!this._oDeliveryDialog) {
                this._oDeliveryDialog = sap.ui.xmlfragment("com.atg.retso.deliverypick.view.DeliveryHelpDialog", this);
                this.getView().addDependent(this._oDeliveryDialog);
            }
            this._oDeliveryDialog.open();
        },
        //On delivery select function
        onDeliverySelect: function (oEvent) {
            const oListitems = oEvent.getParameter("listItem");
            const oData = oListitems.getBindingContext().getObject();
            const sDeliveryNo = oData.VBELN;
            if (!sDeliveryNo) return;

            //Json model data model
            const oModel = this.getView().getModel("deliveryModel");
            //oData data model
            const oModeldt = this.getView().getModel();
            //Set delivery number
            oModel.setProperty("/selectedDelivery/VBELN", sDeliveryNo);

            //Set delivery number against items to item table
            oModeldt.read(`/DeliveryHeader('${sDeliveryNo}')/DeliveryItems`, {
                success: (data) => {
                    oModel.setProperty("/deliveryItems", data.results);
                    this._updatePickingStatus();
                    console.log(data);
                },
                error: () => {
                    sap.m.MessageBox.error("Faild to load delivery items");
                }
            });

            //Set overall delivery picking status
            oModeldt.read(`/DeliveryHeader('${sDeliveryNo}')`, {
                success: (datad) => {
                    pickingStat = datad.DeliveryPickingStatusName;
                    pgiStatus = datad.DeliveryGoodIssueStatusCode;
                    console.log(datad);
                    oModel.setProperty("/pickingStatus", pickingStat);
                    oModel.setProperty("/selectedDelivery/PGISTATUS", pgiStatus || "C");
                    oModel.setProperty("/deliHdrData", datad);
                },
                error: () => {
                    sap.m.MessageBox.error("Faild to load picking status");
                }
            });

            const oTable = this.byId("materialTable");
            const oBinding = oTable.getBinding("items");
            if (oBinding) {
                oBinding.refresh();
            }
            this._oDeliveryDialog.close();
        },
        //Set PGI status
        _updatePickingStatus: function () {
            const oModel = this.getView().getModel("deliveryModel");
            const aItems = oModel.getProperty("/deliveryItems") || [];

            const pickedCount = aItems.filter(item => parseInt(item.PickedQuantity || 0, 10) > 0).length;
            const totalCount = aItems.length;
            const fullyPickedCount = aItems.filter(item =>
                parseInt(item.PickedQuantity || 0, 10) === parseInt(item.OriginalQuantity || 0, 10)
            ).length;

            const isFullyPicked = fullyPickedCount === totalCount && totalCount > 0;

            oModel.setProperty("/pickedCount", pickedCount);
            oModel.setProperty("/totalCount", totalCount);
            oModel.setProperty("/isFullyPicked", isFullyPicked); // <-- Important
        },
        //Scan delivery picking qty
        onScanSuccess: function (oEvent) {
            //Get Scanned EAN number
            const scannedText = oEvent.getParameter("text");
            this.getView().getModel().setProperty("/lastScanned", scannedText);
            if (!scannedText) {
                sap.m.MessageBox.error("No barcode scanned");
                return;
            }

            //Data model for delivery model
            const oModel = this.getView().getModel("deliveryModel");
            //Get delivery related item data
            const aItems = oModel.getProperty("/deliveryItems") || [];
            //Get custom odata service data model
            const owModel = this.getOwnerComponent().getModel("validateDeliveryItm");
            //Set this to that
            const that = this;

            sap.ui.core.BusyIndicator.show(0);
            (async function () {
                let matchFound = false;
                for (let i = 0; i < aItems.length; i++) {
                    const line = aItems[i];
                    try {
                        const sPath = `/DeliveryPicking(DeliveryNumber='${encodeURIComponent(line.DeliveryID)}',ItemNumber='${encodeURIComponent(line.ItemID)}')`;
                        var oContext = owModel.bindContext(sPath);
                        var oData = await oContext.requestObject();
                        if (oData && oData.Ean11 === scannedText) {
                            matchFound = true;
                            that._updatePickingQty(line, oData, scannedText);
                            break;
                        }
                    } catch (err) {
                        console.error("Validation error for line: ", line, err);
                    }
                }

                if (!matchFound) {
                    sap.m.MessageBox.error("UPC does not exist in system");
                    //that._addInvalidItem(scannedText);
                }
            })();
            sap.ui.core.BusyIndicator.hide();
        },
        _updatePickingQty: function (line, oData, scannedText) {
            //Data model for delivery model
            const oModel = this.getView().getModel("deliveryModel");
            //Get delivery related item data
            const aItems = oModel.getProperty("/deliveryItems") || [];
            //Get scanned item index details
            const lineMaterial = line.MaterialID;
            const index = aItems.findIndex(item => item.MaterialID === lineMaterial);

            if (index != -1) {
                let currentQty = parseInt(aItems[index].PickedQuantity || []);
                let deliveryQty = parseInt(aItems[index].OriginalQuantity, 10);

                if (currentQty + 1 > deliveryQty) {
                    sap.m.MessageBox.error("Picking quantity cannot exceed delivery quantity");
                } else {
                    if (!aItems[index].PickedQuantity) {
                        aItems[index].PickedQuantity = parseInt(1);
                    } else {
                        aItems[index].PickedQuantity = parseInt(currentQty + 1);
                    }
                }
                //move top
                const [item] = aItems.splice(index, 1);
                aItems.unshift(item);

                //set update array back
                oModel.setProperty("/deliveryItems", aItems);
                this._updatePickingStatus();
                this._updatePickedQtyBackend(aItems[index], aItems[index].PickedQuantity);
            }
        },
        _updatePickedQtyBackend: async function (item, newQty) {
            const oODataModel = this.getView().getModel();
            const deliveryNumber = item.DeliveryID;
            const itemNumber = item.ItemID;

            if (!deliveryNumber || !itemNumber) {
                console.error("Missing delivery or item number for backend update.");
                return;
            }

            const serialUri = item.SerialNumbers;
            var matAvaiDate = item.MaterialAvailabilityDate;
            var match = matAvaiDate.getTime();
            console.log(matAvaiDate);
            console.log(match);

            try {
                const payload = item;
                delete payload.Etag;
                delete payload.pickingQty;
                payload.ItemAction = "U";
                payload.PickedQuantity = String(newQty);

                const freshItem = await this._loadDeliveryItem(deliveryNumber, item.ItemID);
                payload.__metadata = freshItem.__metadata;

                sap.ui.core.BusyIndicator.show(0);
                oODataModel.update(
                    `/DeliveryItems(DeliveryID='${encodeURIComponent(deliveryNumber)}',ItemID='${encodeURIComponent(item.ItemID)}')`,
                    payload,
                    {
                        success: () => {
                            sap.ui.core.BusyIndicator.hide();
                            sap.m.MessageToast.show("Picked QTY updated!");
                        },
                        error: function (oError) {
                            sap.ui.core.BusyIndicator.hide();
                            sap.m.MessageBox.error("Failed to update picked QTY. Please check errors and try again.");
                            console.error("Failed to save picked QTY:", oError);
                        }
                    }
                );
                sap.ui.core.BusyIndicator.hide();
            } catch (err) {
                sap.ui.core.BusyIndicator.hide();
                sap.m.MessageBox.error("Faild update picked Qty.");
                console.error("Faild update picked Qty.", err);
            }
        },
        _addInvalidItem(scannedText) {
            //Data model for delivery model
            const oModel = this.getView().getModel("deliveryModel");
            //Get delivery related item data
            const aItems = oModel.getProperty("/deliveryItems") || [];
        },
        onScanError: function (oEvent) {
            MessageToast.show("Scan failed: " + oEvent, { duration: 1000 });
        },
        onScanLiveupdate: function (oEvent) {
            // User can implement the validation about inputting value
        },
        onAfterRendering: function () {
            // Reset the scan result
            var oScanButton = Element.getElementById(prefixId + 'sampleBarcodeScannerButton');
            if (oScanButton) {
                $(oScanButton.getDomRef()).on("click", function () {
                    oScanResultText.setText('');
                });
            }
        },
        //On qty changed mannually
        onQtyChange: function (oEvent) {
            const oInput = oEvent.getSource();
            const sPath = oInput.getBindingContext("deliveryModel").getPath();
            const oModel = this.getView().getModel("deliveryModel")

            let iNewQty = parseInt(oInput.getValue(), 10);
            if (!isNaN(iNewQty) || iNewQty < 0) {
                //MessageToast.show("Invalid quantity. Please enter anumber greter than 0");
                // iNewQty = 0;
            }

            const oRow = oModel.getProperty(sPath);
            const iDeliveryQty = parseInt(oRow.OriginalQuantity, 10);
            if (iNewQty > iDeliveryQty) {
                sap.m.MessageBox.error("Picking quantity cannot exceed delivery quantity");
                iNewQty = iDeliveryQty;
            }

            //set value in model
            oModel.setProperty(sPath + "/pickingQty", iNewQty);

            //recalculate tottal pick qty
            const aItems = oModel.getProperty("/deliveryItems") || [];
            const iTotalPiked = aItems.reduce((sum, item) => sum + (parseInt(item.PickedQuantity, 10) || 0), 0);
            oModel.setProperty("/pickedCount", iTotalPiked);

            this._updatePickingStatus();
            this._updatePickedQtyBackend(oRow, parseInt(iNewQty), 10);
        },
        //Trigger PGI
        onSubmit: function () {
            //const that = this;
            MessageBox.confirm("Are you sure you want to post PGI?", {
                onClose: (sAction) => {
                    if (sAction === MessageBox.Action.OK) {
                        this._triggerPGI();
                    }
                }
            });
        },
        //Trigger and PGI
        _triggerPGI: async function () {
            const that = this;
            const oODataModel = this.getOwnerComponent().getModel();
            const oDeliveryModel = this.getView().getModel("deliveryModel");
            //Get Delivery Header data
            const deliveryHeader = oDeliveryModel.getProperty("/selectedDelivery") || [];
            //Pick Selected Delivery Number
            const deliveryNumber = oDeliveryModel.getProperty("/selectedDelivery/VBELN");
            if (!deliveryNumber) {
                sap.m.MessageBox.error("Please select a delivery.");
                return;
            }
            //Pick Selected Delivery Number related items
            const aPickedItems = oDeliveryModel.getProperty("/deliveryItems") || [];
            if (!aPickedItems.length) {
                sap.m.MessageBox.error("No picking items available to post.");
                return;
            }

            try {
                // Enable batching
                oODataModel.setUseBatch(true);
                oODataModel.setDeferredGroups(["batchPGI"]);

                // Add changeset for DeliveryItems updates
                aPickedItems.forEach(async item => {
                    var matAvaiDate = item.MaterialAvailabilityDate;
                    var match = matAvaiDate.getTime();

                    console.log(matAvaiDate);
                    console.log(match);

                    //const picked = parseInt(item.PickedQuantity);

                    const payload = item;
                    payload.ItemAction = "U";
                    delete payload.Etag;
                    delete payload.pickingQty;

                    const freshItem = await this._loadDeliveryItem(deliveryNumber, item.ItemID);
                    payload.__metadata = freshItem.__metadata;
                    console.log(payload);

                    oODataModel.update(
                        `/DeliveryItems(DeliveryID='${encodeURIComponent(deliveryNumber)}',ItemID='${encodeURIComponent(item.ItemID)}')`,
                        payload,
                        {
                            groupId: "batchPGI",
                            changeSetId: "PGI_SET"
                        }
                    );
                });

                //Json model data model
                const oModel = this.getView().getModel("deliveryModel");
                const aItems = oModel.getProperty("/deliHdrData") || {}
                console.log(aItems);

                const oDataH = await this._loadFullDeliveryHeader(deliveryNumber);
                oDataH.Action = "SGI";
                oDataH.GoodsIssueActualDate = "/Date(" + new Date().getTime() + ")/";
                console.log(oDataH);

                oODataModel.update(
                    `/DeliveryHeader('${encodeURIComponent(deliveryNumber)}')`,
                    oDataH,
                    {
                        groupId: "batchPGI",
                        changeSetId: "PGI_SET"
                    }
                );

                // Submit batch
                sap.ui.core.BusyIndicator.show(0);
                await new Promise((resolve, reject) => {
                    oODataModel.submitChanges({
                        groupId: "batchPGI",
                        success: resolve,
                        error: reject
                    });
                });

                sap.ui.core.BusyIndicator.hide();
                sap.m.MessageToast.show("PGI successfully posted!");
            } catch (err) {
                sap.ui.core.BusyIndicator.hide();
                sap.m.MessageBox.error("Faild to post PGI. Please check errors and try again.");
                console.error("Batch PGi error:", err);
            }
        },
        _loadFullDeliveryHeader: function (deliveryNumber) {
            const oModel = this.getView().getModel();

            return new Promise((resolve, reject) => {
                oModel.read(`/DeliveryHeader('${encodeURIComponent(deliveryNumber)}')`, {
                    success: resolve,
                    error: reject
                });
            });
        },
        _loadDeliveryItem: function (deliveryId, itemId) {
            const oODataModel = this.getView().getModel();

            return new Promise((resolve, reject) => {
                oODataModel.read(
                    `/DeliveryItems(DeliveryID='${encodeURIComponent(deliveryId)}',ItemID='${encodeURIComponent(itemId)}')`,
                    {
                        success: resolve,
                        error: reject
                    }
                );
            });
        },
        //Genarating HU Numner
        onNewBox: function () {
            MessageBox.confirm("Close this box and add a new one?", {
                onClose: (sAction) => {
                    if (sAction === MessageBox.Action.OK) {
                        this._addNewBox();
                    }
                }
            });
        },
        _addNewBox: async function () {
            const that = this;
            const oODataModel = this.getOwnerComponent().getModel("validateDeliveryItm");
            console.log("Custom Odata validate EAN", oODataModel);

            const oDeliveryModel = this.getView().getModel("deliveryModel");
            const deliveryNumber = oDeliveryModel.getProperty("/selectedDelivery/VBELN");

            if (!deliveryNumber) {
                sap.m.MessageBox.error("Please select a delivery first.");
                return;
            }
            var sPath = "/createHUNumber";

            this._createHUviaStandardAPI();

            // sap.ui.core.BusyIndicator.show(0);

            // const oContext = this.getView().getBindingContext(); // context of LeaveRequest
            // console.log("Custom Odata binding context", oContext);

            // oODataModelv2.callFunction(sPath, {
            //     method: "POST", // or "GET" depending on your action
            //     urlParameters: {
            //         DeliveryNumber: deliveryNumber
            //     },
            //     success: function (oData, response) {
            //         sap.ui.core.BusyIndicator.hide();
            //         sap.m.MessageToast.show("Handling Unit Created");
            //     },
            //     error: function (oError) {
            //         sap.ui.core.BusyIndicator.hide();
            //         MessageBox.error("Handling Unit Creattion failed");
            //     }
            // });
        },
        //Create HU numbers
        _createHUviaStandardAPI: function () {
            //Data model for delivery model
            const oModel = this.getView().getModel("deliveryModel");
            //Get custom odata service data model
            const oHUModel = this.getOwnerComponent().getModel("handlingunit");
            //Get delivery related item data
            const aItems = oModel.getProperty("/deliveryItems") || [];

            const oPayload = {
                HandlingUnitTye: "0002",
                PackingMaterial: "903320022",
                Plant: aItems[0].PlantCode,
                StorageLocation: aItems[0].StorageLocationCode
            }

            const oListBinding = oHUModel.bindList("/A_HandlingUnit");

            // Attach event to know when data is ready
            oListBinding.attachEventOnce("dataReceived", () => {
                sap.ui.core.BusyIndicator.hide();
                // Optionally you can refresh your model or fetch the new HU entity
                sap.m.MessageToast.show("Handling Unit created successfully!");
            });

            try {
                const oContext = oListBinding.create(oPayload);

                // You can *immediately* add to your frontend model (optimistic)
                const oData = oContext.getObject();

                if (oData && oData.HandlingUnit) {
                    let aHUs = oDeliveryModel.getProperty("/handlingUnits") || [];
                    aHUs.push({ HUNumber: oData.HandlingUnit });
                    oDeliveryModel.setProperty("/handlingUnits", aHUs);
                    oDeliveryModel.setProperty("/currentHUNumber", oData.HandlingUnit);
                }

            } catch (error) {
                sap.ui.core.BusyIndicator.hide();
                console.error("Error creating HU:", error);
                sap.m.MessageBox.error("Failed to create Handling Unit. Please try again.");
            }

        },
        //check invalid items
        _addInvalidItem: function () {
            const oModel = oEvent.getModel();
            const aItems = oModel.getProprty("/Items") || [];

            aItems = unshift({ material: ean, quantity: 0, invalid: true });
            oModel.setProperty("/items", aItems);
            oModel.refresh(true);
        },
        _addOrUpdateItem: function (material) {
            const oModel = oEvent.getModel();
            const aItems = oModel.getProprty("/Items") || [];
            const iTindex = aItems.findIndex(i => i.material === material);

            if (iTindex !== -1) {
                aItems[iTindex].quantity += 1;
                const [item] = aItems.splice(iTindex, 1);
                aItems.unshift(item);
            } else {
                aItems.unshift({ material: material, quantity: 1, invalid: false });
            }
            oModel.setProperty("/items", aItems);
        },
        onCloseDeliveryDialog: function () {
            if (this._oDeliveryDialog) {
                this._oDeliveryDialog.close();
            }

            if (this._oDeliveryDialog1) {
                this._oDeliveryDialog1.close();
            }
        },
        onSearchDelivery: function (oEvent) {
            const sQuery = oEvent.getParameter("newValue").toLowerCase() || "";
            const oList = sap.ui.getCore().byId("deliveryList");
            if (!oList) {
                console.log("List not Found");
                return;
            }

            const oBinding = oList.getBinding("items");
            if (oBinding) {
                oBinding.filter([
                    new sap.ui.model.Filter("VBELN", sap.ui.model.FilterOperator.Contains, sQuery)
                ]);
            }

            const oModel = oEvent.getModel();
            oModel.read("/VL_SH_H_VMVLA_SHP_ODATA")
        },
        // onSuggestDelivery1: function (oEvent) {
        //     const sValue = oEvent.getParameter("suggestValue");
        //     const oInput = oEvent.getSource();
        //     const oFilter = new sap.ui.model.Filter("DeliveryID", sap.ui.model.FilterOperator.Contains, sValue);
        //     const oBinding = oInput.getBinding("suggestionItems");

        //     if (oBinding) {
        //         const oFilter = new sap.ui.model.Filter("VBELN", sap.ui.model.FilterOperator.Contains, sValue);
        //         oBinding.filter([oFilter]);
        //     } else {
        //         console.error("Binding for suggestionItems not available.");
        //         console.error("Binding path", oInput.getBinding("suggestionItems"));
        //     }
        // },
        onSuggestDelivery: function (oEvent) {
            const sValue = oEvent.getParameter("suggestValue");
            const oInput = oEvent.getSource();

            const oBinding = oInput.getBinding("suggestionItems");
            if (!oBinding) {
                console.error("No binding for suggestionItems!");
                return;
            }

            if (!sValue) {
                oBinding.filter([]);
                return;
            }

            const oFilter = new sap.ui.model.Filter(
                "VBELN",
                sap.ui.model.FilterOperator.Contains,
                sValue
            );

            oBinding.filter([oFilter]);
        }
    });
});