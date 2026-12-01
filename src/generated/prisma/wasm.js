
Object.defineProperty(exports, "__esModule", { value: true });

const {
  Decimal,
  objectEnumValues,
  makeStrictEnum,
  Public,
  getRuntime,
  skip
} = require('./runtime/index-browser.js')


const Prisma = {}

exports.Prisma = Prisma
exports.$Enums = {}

/**
 * Prisma Client JS version: 5.22.0
 * Query Engine version: 605197351a3c8bdd595af2d2a9bc3025bca48ea2
 */
Prisma.prismaVersion = {
  client: "5.22.0",
  engine: "605197351a3c8bdd595af2d2a9bc3025bca48ea2"
}

Prisma.PrismaClientKnownRequestError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientKnownRequestError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)};
Prisma.PrismaClientUnknownRequestError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientUnknownRequestError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.PrismaClientRustPanicError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientRustPanicError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.PrismaClientInitializationError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientInitializationError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.PrismaClientValidationError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientValidationError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.NotFoundError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`NotFoundError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.Decimal = Decimal

/**
 * Re-export of sql-template-tag
 */
Prisma.sql = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`sqltag is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.empty = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`empty is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.join = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`join is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.raw = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`raw is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.validator = Public.validator

/**
* Extensions
*/
Prisma.getExtensionContext = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`Extensions.getExtensionContext is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.defineExtension = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`Extensions.defineExtension is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}

/**
 * Shorthand utilities for JSON filtering
 */
Prisma.DbNull = objectEnumValues.instances.DbNull
Prisma.JsonNull = objectEnumValues.instances.JsonNull
Prisma.AnyNull = objectEnumValues.instances.AnyNull

Prisma.NullTypes = {
  DbNull: objectEnumValues.classes.DbNull,
  JsonNull: objectEnumValues.classes.JsonNull,
  AnyNull: objectEnumValues.classes.AnyNull
}



/**
 * Enums
 */

exports.Prisma.TransactionIsolationLevel = makeStrictEnum({
  ReadUncommitted: 'ReadUncommitted',
  ReadCommitted: 'ReadCommitted',
  RepeatableRead: 'RepeatableRead',
  Serializable: 'Serializable'
});

exports.Prisma.UserScalarFieldEnum = {
  id: 'id',
  name: 'name',
  email: 'email',
  password: 'password',
  role: 'role',
  department: 'department',
  active: 'active',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.FormScalarFieldEnum = {
  id: 'id',
  title: 'title',
  description: 'description',
  category: 'category',
  fields: 'fields',
  active: 'active',
  version: 'version',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  createdById: 'createdById'
};

exports.Prisma.FormSubmissionScalarFieldEnum = {
  id: 'id',
  formId: 'formId',
  data: 'data',
  status: 'status',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  submittedById: 'submittedById',
  approvedById: 'approvedById'
};

exports.Prisma.RecordScalarFieldEnum = {
  id: 'id',
  title: 'title',
  type: 'type',
  description: 'description',
  data: 'data',
  tags: 'tags',
  archived: 'archived',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  createdById: 'createdById'
};

exports.Prisma.PreOpInspectionScalarFieldEnum = {
  id: 'id',
  date: 'date',
  shift: 'shift',
  status: 'status',
  sections: 'sections',
  correctiveAction: 'correctiveAction',
  supervisorSignature: 'supervisorSignature',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById'
};

exports.Prisma.PreOp624InspectionScalarFieldEnum = {
  id: 'id',
  date: 'date',
  conductedBy: 'conductedBy',
  rows: 'rows',
  hasNotOk: 'hasNotOk',
  overallOk: 'overallOk',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById',
  linkedInstanceId: 'linkedInstanceId'
};

exports.Prisma.DailyClean624RecordScalarFieldEnum = {
  id: 'id',
  date: 'date',
  time: 'time',
  facility: 'facility',
  conductedBy: 'conductedBy',
  initials: 'initials',
  rows: 'rows',
  doneCount: 'doneCount',
  naCount: 'naCount',
  notDoneCount: 'notDoneCount',
  allergenChange: 'allergenChange',
  notes: 'notes',
  instructionsVer: 'instructionsVer',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById',
  linkedInstanceId: 'linkedInstanceId'
};

exports.Prisma.BatchSheetTemplateScalarFieldEnum = {
  id: 'id',
  name: 'name',
  description: 'description',
  category: 'category',
  productCode: 'productCode',
  isActive: 'isActive',
  ingredients: 'ingredients',
  packaging: 'packaging',
  ovensAvailable: 'ovensAvailable',
  calibrationWeights: 'calibrationWeights',
  ccpSettings: 'ccpSettings',
  ccpNumSessions: 'ccpNumSessions',
  ccpRequireTimestamp: 'ccpRequireTimestamp',
  endOfProductionFields: 'endOfProductionFields',
  primaryUnitName: 'primaryUnitName',
  hasInternalUnits: 'hasInternalUnits',
  internalUnitName: 'internalUnitName',
  internalUnitsPerPrimary: 'internalUnitsPerPrimary',
  declaredAllergens: 'declaredAllergens',
  hasExpirationDate: 'hasExpirationDate',
  releaseChecklistItems: 'releaseChecklistItems',
  productId: 'productId',
  legacyRecipe: 'legacyRecipe',
  baseUnitName: 'baseUnitName',
  baseUnitIsFinished: 'baseUnitIsFinished',
  createdById: 'createdById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.BatchSheetSubmissionScalarFieldEnum = {
  id: 'id',
  templateId: 'templateId',
  templateName: 'templateName',
  productionDate: 'productionDate',
  productionLot: 'productionLot',
  expirationDate: 'expirationDate',
  shift: 'shift',
  supervisorName: 'supervisorName',
  numEmployees: 'numEmployees',
  status: 'status',
  section1: 'section1',
  section2_allergen: 'section2_allergen',
  section3: 'section3',
  section4: 'section4',
  section5: 'section5',
  section6: 'section6',
  notes: 'notes',
  lastSavedAt: 'lastSavedAt',
  lastActiveSection: 'lastActiveSection',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById',
  productId: 'productId',
  recipeSnapshot: 'recipeSnapshot',
  baseUnitName: 'baseUnitName',
  baseUnitIsFinished: 'baseUnitIsFinished',
  adminNotes: 'adminNotes',
  adminNotesUpdatedByName: 'adminNotesUpdatedByName',
  adminNotesUpdatedAt: 'adminNotesUpdatedAt',
  taskInstanceId: 'taskInstanceId'
};

exports.Prisma.DailyCleaningChecklistScalarFieldEnum = {
  id: 'id',
  area: 'area',
  date: 'date',
  allMachinesCleaned: 'allMachinesCleaned',
  prepToolsCleaned: 'prepToolsCleaned',
  floorsMoppedSwept: 'floorsMoppedSwept',
  bakingTraysCleaned: 'bakingTraysCleaned',
  foodSurfacesCleaned: 'foodSurfacesCleaned',
  trashEmptied: 'trashEmptied',
  items: 'items',
  checkedBy: 'checkedBy',
  notes: 'notes',
  status: 'status',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById'
};

exports.Prisma.MonthlyCleaningChecklistScalarFieldEnum = {
  id: 'id',
  date: 'date',
  items: 'items',
  checkedBy: 'checkedBy',
  notes: 'notes',
  status: 'status',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById'
};

exports.Prisma.MaterialScalarFieldEnum = {
  id: 'id',
  name: 'name',
  description: 'description',
  category: 'category',
  unit: 'unit',
  isOrganic: 'isOrganic',
  isAllergen: 'isAllergen',
  allergens: 'allergens',
  isGlutenFree: 'isGlutenFree',
  hasSpecialRisk: 'hasSpecialRisk',
  specialRiskTypes: 'specialRiskTypes',
  isActive: 'isActive',
  materialType: 'materialType',
  sourceProductId: 'sourceProductId',
  isTemperatureSensitive: 'isTemperatureSensitive',
  coaRequired: 'coaRequired',
  minimumStockQuantity: 'minimumStockQuantity',
  minimumStockUnit: 'minimumStockUnit',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.SupplierScalarFieldEnum = {
  id: 'id',
  name: 'name',
  manufacturerName: 'manufacturerName',
  contactName: 'contactName',
  email: 'email',
  phone: 'phone',
  address: 'address',
  notes: 'notes',
  status: 'status',
  isActive: 'isActive',
  supplierType: 'supplierType',
  isSystemLocked: 'isSystemLocked',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.SupplierBrandScalarFieldEnum = {
  id: 'id',
  supplierId: 'supplierId',
  brandName: 'brandName',
  description: 'description',
  isActive: 'isActive',
  createdAt: 'createdAt'
};

exports.Prisma.SupplierMaterialScalarFieldEnum = {
  id: 'id',
  supplierId: 'supplierId',
  materialId: 'materialId',
  createdAt: 'createdAt'
};

exports.Prisma.DocumentRequirementScalarFieldEnum = {
  id: 'id',
  name: 'name',
  description: 'description',
  requirementType: 'requirementType',
  isRequired: 'isRequired',
  isActive: 'isActive',
  sortOrder: 'sortOrder',
  isSystemLocked: 'isSystemLocked',
  triggerType: 'triggerType',
  triggerCondition: 'triggerCondition',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.FormTemplateScalarFieldEnum = {
  id: 'id',
  name: 'name',
  description: 'description',
  filePath: 'filePath',
  fileUrl: 'fileUrl',
  fileName: 'fileName',
  fileSize: 'fileSize',
  mimeType: 'mimeType',
  requirementId: 'requirementId',
  uploadedById: 'uploadedById',
  uploadedAt: 'uploadedAt',
  updatedAt: 'updatedAt',
  isActive: 'isActive'
};

exports.Prisma.SupplierDocumentScalarFieldEnum = {
  id: 'id',
  supplierId: 'supplierId',
  requirementId: 'requirementId',
  fileName: 'fileName',
  fileUrl: 'fileUrl',
  fileSize: 'fileSize',
  mimeType: 'mimeType',
  expiresAt: 'expiresAt',
  uploadedAt: 'uploadedAt',
  notes: 'notes',
  receivingRecordId: 'receivingRecordId',
  lotNumber: 'lotNumber'
};

exports.Prisma.PerDeliveryObligationScalarFieldEnum = {
  id: 'id',
  supplierId: 'supplierId',
  materialId: 'materialId',
  receivingRecordId: 'receivingRecordId',
  lotNumber: 'lotNumber',
  requirementId: 'requirementId',
  status: 'status',
  documentId: 'documentId',
  createdAt: 'createdAt',
  fulfilledAt: 'fulfilledAt'
};

exports.Prisma.SupplierStatusLogScalarFieldEnum = {
  id: 'id',
  supplierId: 'supplierId',
  status: 'status',
  reason: 'reason',
  createdAt: 'createdAt'
};

exports.Prisma.ProductScalarFieldEnum = {
  id: 'id',
  name: 'name',
  category: 'category',
  productCode: 'productCode',
  description: 'description',
  isActive: 'isActive',
  recipe: 'recipe',
  allergenProfile: 'allergenProfile',
  isOrganic: 'isOrganic',
  isGlutenFree: 'isGlutenFree',
  supplierExposure: 'supplierExposure',
  shelfLifeMonths: 'shelfLifeMonths',
  presentations: 'presentations',
  isWipMaterial: 'isWipMaterial',
  createdById: 'createdById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.PurchaseOrderScalarFieldEnum = {
  id: 'id',
  poNumber: 'poNumber',
  supplierId: 'supplierId',
  supplierName: 'supplierName',
  status: 'status',
  sentDate: 'sentDate',
  estimatedDeliveryDate: 'estimatedDeliveryDate',
  actualDeliveryDate: 'actualDeliveryDate',
  notes: 'notes',
  forecastPeriodFrom: 'forecastPeriodFrom',
  forecastPeriodTo: 'forecastPeriodTo',
  createdById: 'createdById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  closedAt: 'closedAt',
  closedBy: 'closedBy',
  closeNote: 'closeNote'
};

exports.Prisma.PurchaseOrderItemScalarFieldEnum = {
  id: 'id',
  poId: 'poId',
  materialId: 'materialId',
  materialName: 'materialName',
  qtyOrdered: 'qtyOrdered',
  unit: 'unit',
  qtyReceived: 'qtyReceived',
  qtyRemaining: 'qtyRemaining',
  isFullyReceived: 'isFullyReceived',
  source: 'source',
  wipMaterialName: 'wipMaterialName',
  notes: 'notes'
};

exports.Prisma.ReceivingRecordScalarFieldEnum = {
  id: 'id',
  recordNumber: 'recordNumber',
  date: 'date',
  timeReceived: 'timeReceived',
  receivedById: 'receivedById',
  purchaseOrderNumber: 'purchaseOrderNumber',
  materialId: 'materialId',
  materialName: 'materialName',
  isUnregisteredMaterial: 'isUnregisteredMaterial',
  materialCategoryFreetext: 'materialCategoryFreetext',
  supplierId: 'supplierId',
  supplierName: 'supplierName',
  brandId: 'brandId',
  brandName: 'brandName',
  lotNumber: 'lotNumber',
  quantityReceived: 'quantityReceived',
  unit: 'unit',
  expirationDate: 'expirationDate',
  conditionCheck: 'conditionCheck',
  coaRequired: 'coaRequired',
  coaReceived: 'coaReceived',
  coaDocumentUrl: 'coaDocumentUrl',
  submittedAt: 'submittedAt',
  notes: 'notes',
  poId: 'poId',
  poNumber: 'poNumber',
  noPOReason: 'noPOReason'
};

exports.Prisma.QuarantineRecordScalarFieldEnum = {
  id: 'id',
  recordNumber: 'recordNumber',
  receivingRecordId: 'receivingRecordId',
  materialName: 'materialName',
  supplierName: 'supplierName',
  lotNumber: 'lotNumber',
  quantity: 'quantity',
  unit: 'unit',
  quarantineReason: 'quarantineReason',
  actionTaken: 'actionTaken',
  quarantineLocation: 'quarantineLocation',
  adminNotified: 'adminNotified',
  status: 'status',
  resolutionNotes: 'resolutionNotes',
  resolvedById: 'resolvedById',
  resolvedAt: 'resolvedAt',
  createdAt: 'createdAt'
};

exports.Prisma.InventoryLotScalarFieldEnum = {
  id: 'id',
  materialId: 'materialId',
  materialName: 'materialName',
  supplierId: 'supplierId',
  supplierName: 'supplierName',
  brandId: 'brandId',
  brandName: 'brandName',
  lotNumber: 'lotNumber',
  receivingRecordId: 'receivingRecordId',
  quantityReceived: 'quantityReceived',
  quantityRemaining: 'quantityRemaining',
  unit: 'unit',
  receivedDate: 'receivedDate',
  expirationDate: 'expirationDate',
  status: 'status',
  isConditional: 'isConditional',
  conditionalNotes: 'conditionalNotes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.InventoryMovementScalarFieldEnum = {
  id: 'id',
  inventoryLotId: 'inventoryLotId',
  materialId: 'materialId',
  materialName: 'materialName',
  lotNumber: 'lotNumber',
  movementType: 'movementType',
  quantity: 'quantity',
  unit: 'unit',
  referenceType: 'referenceType',
  referenceId: 'referenceId',
  referenceNumber: 'referenceNumber',
  quantityBefore: 'quantityBefore',
  quantityAfter: 'quantityAfter',
  performedById: 'performedById',
  performedAt: 'performedAt',
  notes: 'notes'
};

exports.Prisma.CycleCountScalarFieldEnum = {
  id: 'id',
  countDate: 'countDate',
  materialId: 'materialId',
  materialName: 'materialName',
  inventoryLotId: 'inventoryLotId',
  lotNumber: 'lotNumber',
  quantityExpected: 'quantityExpected',
  quantityCounted: 'quantityCounted',
  quantityCountedOriginal: 'quantityCountedOriginal',
  quantityCountedOriginalUnit: 'quantityCountedOriginalUnit',
  variance: 'variance',
  unit: 'unit',
  reason: 'reason',
  reasonOther: 'reasonOther',
  performedById: 'performedById',
  performedAt: 'performedAt',
  notes: 'notes'
};

exports.Prisma.InitialStockEntryScalarFieldEnum = {
  id: 'id',
  materialId: 'materialId',
  materialName: 'materialName',
  supplierId: 'supplierId',
  supplierName: 'supplierName',
  brandId: 'brandId',
  brandName: 'brandName',
  lotNumber: 'lotNumber',
  quantity: 'quantity',
  unit: 'unit',
  expirationDate: 'expirationDate',
  dateReceived: 'dateReceived',
  notes: 'notes',
  inventoryLotId: 'inventoryLotId',
  enteredById: 'enteredById',
  enteredAt: 'enteredAt'
};

exports.Prisma.AuditLogScalarFieldEnum = {
  id: 'id',
  action: 'action',
  entity: 'entity',
  entityId: 'entityId',
  userId: 'userId',
  userName: 'userName',
  details: 'details',
  createdAt: 'createdAt'
};

exports.Prisma.StockAlertAcknowledgmentScalarFieldEnum = {
  id: 'id',
  materialId: 'materialId',
  alertType: 'alertType',
  acknowledgedById: 'acknowledgedById',
  acknowledgedAt: 'acknowledgedAt',
  note: 'note',
  isResolved: 'isResolved',
  resolvedAt: 'resolvedAt',
  expiresAt: 'expiresAt'
};

exports.Prisma.ForecastExclusionScalarFieldEnum = {
  id: 'id',
  excludedById: 'excludedById',
  excludedAt: 'excludedAt',
  productionDate: 'productionDate',
  productName: 'productName',
  productId: 'productId',
  baseUnitCount: 'baseUnitCount',
  reason: 'reason',
  isActive: 'isActive',
  createdAt: 'createdAt'
};

exports.Prisma.InventoryAuditExclusionScalarFieldEnum = {
  id: 'id',
  submissionId: 'submissionId',
  materialId: 'materialId',
  exclusionReason: 'exclusionReason',
  excludedById: 'excludedById',
  excludedAt: 'excludedAt'
};

exports.Prisma.ShipstationProductScalarFieldEnum = {
  id: 'id',
  shipstationProductId: 'shipstationProductId',
  name: 'name',
  sku: 'sku',
  upc: 'upc',
  isBundle: 'isBundle',
  isActive: 'isActive',
  fsmsPresentationId: 'fsmsPresentationId',
  fsmsProductId: 'fsmsProductId',
  configStatus: 'configStatus',
  ignoredReason: 'ignoredReason',
  lastSyncedAt: 'lastSyncedAt',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ShipstationBundleComponentScalarFieldEnum = {
  id: 'id',
  bundleProductId: 'bundleProductId',
  componentProductId: 'componentProductId',
  quantityPerBundle: 'quantityPerBundle',
  fsmsPresentationId: 'fsmsPresentationId',
  fsmsProductId: 'fsmsProductId'
};

exports.Prisma.ShipstationBundleConfigScalarFieldEnum = {
  id: 'id',
  bundleProductId: 'bundleProductId',
  componentProductId: 'componentProductId',
  fsmsPresentationId: 'fsmsPresentationId',
  fsmsProductId: 'fsmsProductId',
  quantityPerBundle: 'quantityPerBundle',
  createdBy: 'createdBy',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ShipstationShipmentScalarFieldEnum = {
  id: 'id',
  shipstationShipmentId: 'shipstationShipmentId',
  shipstationOrderId: 'shipstationOrderId',
  shipstationOrderNumber: 'shipstationOrderNumber',
  storeId: 'storeId',
  storeName: 'storeName',
  customerName: 'customerName',
  customerEmail: 'customerEmail',
  orderDate: 'orderDate',
  shipDate: 'shipDate',
  voided: 'voided',
  voidDate: 'voidDate',
  syncRunId: 'syncRunId',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ShipstationShipmentItemScalarFieldEnum = {
  id: 'id',
  shipmentId: 'shipmentId',
  shipstationProductId: 'shipstationProductId',
  productName: 'productName',
  upc: 'upc',
  quantityShipped: 'quantityShipped',
  isBundleComponent: 'isBundleComponent',
  bundleProductName: 'bundleProductName',
  fsmsPresentationId: 'fsmsPresentationId',
  fsmsProductId: 'fsmsProductId',
  fsmsBatchSheetId: 'fsmsBatchSheetId',
  fsmsMatchStatus: 'fsmsMatchStatus',
  configStatus: 'configStatus',
  createdAt: 'createdAt'
};

exports.Prisma.ShipstationSyncLogScalarFieldEnum = {
  id: 'id',
  startedAt: 'startedAt',
  completedAt: 'completedAt',
  status: 'status',
  shipmentsFetched: 'shipmentsFetched',
  shipmentsNew: 'shipmentsNew',
  shipmentsVoided: 'shipmentsVoided',
  itemsProcessed: 'itemsProcessed',
  itemsMatched: 'itemsMatched',
  itemsUnmatched: 'itemsUnmatched',
  dateRangeFrom: 'dateRangeFrom',
  dateRangeTo: 'dateRangeTo',
  errorMessage: 'errorMessage',
  notes: 'notes',
  createdAt: 'createdAt'
};

exports.Prisma.RdIngredientScalarFieldEnum = {
  id: 'id',
  name: 'name',
  category: 'category',
  unit: 'unit',
  supplierSource: 'supplierSource',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  createdById: 'createdById'
};

exports.Prisma.RdProjectScalarFieldEnum = {
  id: 'id',
  name: 'name',
  description: 'description',
  productType: 'productType',
  targetServingSize: 'targetServingSize',
  startedDate: 'startedDate',
  targetLaunchDate: 'targetLaunchDate',
  status: 'status',
  targetCalories: 'targetCalories',
  targetCaloriesTolerance: 'targetCaloriesTolerance',
  targetFat: 'targetFat',
  targetFatTolerance: 'targetFatTolerance',
  targetSaturatedFat: 'targetSaturatedFat',
  targetSaturatedFatTolerance: 'targetSaturatedFatTolerance',
  targetCarbs: 'targetCarbs',
  targetCarbsTolerance: 'targetCarbsTolerance',
  targetFiber: 'targetFiber',
  targetFiberTolerance: 'targetFiberTolerance',
  targetSugars: 'targetSugars',
  targetSugarsTolerance: 'targetSugarsTolerance',
  targetAddedSugars: 'targetAddedSugars',
  targetAddedSugarsTolerance: 'targetAddedSugarsTolerance',
  targetProtein: 'targetProtein',
  targetProteinTolerance: 'targetProteinTolerance',
  targetSodium: 'targetSodium',
  targetSodiumTolerance: 'targetSodiumTolerance',
  collaborators: 'collaborators',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  createdById: 'createdById'
};

exports.Prisma.RdIterationScalarFieldEnum = {
  id: 'id',
  projectId: 'projectId',
  iterationNumber: 'iterationNumber',
  datePerformed: 'datePerformed',
  performedBy: 'performedBy',
  batchSize: 'batchSize',
  recipe: 'recipe',
  changesFromPrior: 'changesFromPrior',
  processNotes: 'processNotes',
  outcome: 'outcome',
  nextSteps: 'nextSteps',
  status: 'status',
  actualCalories: 'actualCalories',
  actualFat: 'actualFat',
  actualSaturatedFat: 'actualSaturatedFat',
  actualCarbs: 'actualCarbs',
  actualFiber: 'actualFiber',
  actualSugars: 'actualSugars',
  actualAddedSugars: 'actualAddedSugars',
  actualProtein: 'actualProtein',
  actualSodium: 'actualSodium',
  servingSizeG: 'servingSizeG',
  servingSizeLabel: 'servingSizeLabel',
  servingsPerContainer: 'servingsPerContainer',
  calculatedAddedSugars: 'calculatedAddedSugars',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.RdSensoryEvaluationScalarFieldEnum = {
  id: 'id',
  iterationId: 'iterationId',
  evaluatorName: 'evaluatorName',
  evaluationDate: 'evaluationDate',
  ratingAppearance: 'ratingAppearance',
  ratingAroma: 'ratingAroma',
  ratingTexture: 'ratingTexture',
  ratingSweetness: 'ratingSweetness',
  ratingFlavorIntensity: 'ratingFlavorIntensity',
  ratingOverall: 'ratingOverall',
  notes: 'notes',
  recommendation: 'recommendation',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.RdAttachmentScalarFieldEnum = {
  id: 'id',
  iterationId: 'iterationId',
  fileName: 'fileName',
  fileUrl: 'fileUrl',
  fileSize: 'fileSize',
  fileType: 'fileType',
  description: 'description',
  uploadedById: 'uploadedById',
  uploadedAt: 'uploadedAt'
};

exports.Prisma.RdNutritionProfileScalarFieldEnum = {
  id: 'id',
  materialId: 'materialId',
  rdIngredientId: 'rdIngredientId',
  ingredientName: 'ingredientName',
  caloriesPer100g: 'caloriesPer100g',
  fatPer100g: 'fatPer100g',
  saturatedFatPer100g: 'saturatedFatPer100g',
  transFatPer100g: 'transFatPer100g',
  cholesterolPer100g: 'cholesterolPer100g',
  sodiumPer100g: 'sodiumPer100g',
  carbsPer100g: 'carbsPer100g',
  fiberPer100g: 'fiberPer100g',
  sugarsPer100g: 'sugarsPer100g',
  proteinPer100g: 'proteinPer100g',
  usdaFdcId: 'usdaFdcId',
  usdaFoodDescription: 'usdaFoodDescription',
  dataSource: 'dataSource',
  containsAddedSugars: 'containsAddedSugars',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  createdById: 'createdById'
};

exports.Prisma.MonthlyCleaningDraftScalarFieldEnum = {
  id: 'id',
  monthKey: 'monthKey',
  status: 'status',
  submittedAt: 'submittedAt',
  submittedBy: 'submittedBy',
  items: 'items',
  lastEditedBy: 'lastEditedBy',
  lastEditedAt: 'lastEditedAt',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.InventoryAuditAcknowledgmentScalarFieldEnum = {
  id: 'id',
  lotNumber: 'lotNumber',
  materialId: 'materialId',
  acknowledgedById: 'acknowledgedById',
  acknowledgedAt: 'acknowledgedAt',
  note: 'note',
  discrepancyType: 'discrepancyType',
  discrepancyGap: 'discrepancyGap',
  sourceType: 'sourceType',
  createdAt: 'createdAt'
};

exports.Prisma.CertificationScalarFieldEnum = {
  id: 'id',
  name: 'name',
  isActive: 'isActive',
  createdAt: 'createdAt'
};

exports.Prisma.SopDocumentScalarFieldEnum = {
  id: 'id',
  title: 'title',
  documentNumber: 'documentNumber',
  driveUrl: 'driveUrl',
  ownerId: 'ownerId',
  currentVersion: 'currentVersion',
  appliesToAll: 'appliesToAll',
  lastReviewedAt: 'lastReviewedAt',
  nextReviewAt: 'nextReviewAt',
  notes: 'notes',
  isArchived: 'isArchived',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.SopCertificationScopeScalarFieldEnum = {
  sopId: 'sopId',
  certificationId: 'certificationId'
};

exports.Prisma.SopTagScalarFieldEnum = {
  id: 'id',
  name: 'name',
  createdAt: 'createdAt'
};

exports.Prisma.SopDocumentTagScalarFieldEnum = {
  sopId: 'sopId',
  tagId: 'tagId'
};

exports.Prisma.SopReviewLogScalarFieldEnum = {
  id: 'id',
  sopId: 'sopId',
  eventType: 'eventType',
  reviewedById: 'reviewedById',
  reviewedAt: 'reviewedAt',
  versionAtTime: 'versionAtTime',
  driveUrlAtTime: 'driveUrlAtTime',
  note: 'note',
  createdAt: 'createdAt'
};

exports.Prisma.SopReminderScalarFieldEnum = {
  id: 'id',
  sopId: 'sopId',
  stage: 'stage',
  cycleStartAt: 'cycleStartAt',
  taskId: 'taskId',
  createdAt: 'createdAt'
};

exports.Prisma.FacilityScalarFieldEnum = {
  id: 'id',
  name: 'name',
  calendarTabName: 'calendarTabName',
  lastCalendarSyncAt: 'lastCalendarSyncAt',
  lastCalendarSyncError: 'lastCalendarSyncError',
  createdAt: 'createdAt'
};

exports.Prisma.TaskRuleScalarFieldEnum = {
  id: 'id',
  title: 'title',
  description: 'description',
  facilityId: 'facilityId',
  ownerId: 'ownerId',
  triggerType: 'triggerType',
  recurrenceUnit: 'recurrenceUnit',
  recurrenceEvery: 'recurrenceEvery',
  recurrenceStart: 'recurrenceStart',
  recurrenceEndOfMonth: 'recurrenceEndOfMonth',
  formKey: 'formKey',
  productName: 'productName',
  escalateAfterDays: 'escalateAfterDays',
  isActive: 'isActive',
  isArchived: 'isArchived',
  archivedAt: 'archivedAt',
  windowMode: 'windowMode',
  windowDaysBefore: 'windowDaysBefore',
  sortOrder: 'sortOrder',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.RuleInstanceScalarFieldEnum = {
  id: 'id',
  ruleId: 'ruleId',
  dueDate: 'dueDate',
  status: 'status',
  label: 'label',
  doneAt: 'doneAt',
  doneById: 'doneById',
  skippedAt: 'skippedAt',
  skippedById: 'skippedById',
  skipReason: 'skipReason',
  needsAdminReview: 'needsAdminReview',
  reviewReason: 'reviewReason',
  calendarKey: 'calendarKey',
  source: 'source',
  ownerUserId: 'ownerUserId',
  completedLate: 'completedLate',
  daysLate: 'daysLate',
  completedBySubmissionId: 'completedBySubmissionId',
  sortKey: 'sortKey',
  missedReason: 'missedReason',
  markedMissedById: 'markedMissedById',
  markedMissedAt: 'markedMissedAt',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TaskInstanceAuditScalarFieldEnum = {
  id: 'id',
  instanceId: 'instanceId',
  action: 'action',
  userId: 'userId',
  note: 'note',
  createdAt: 'createdAt'
};

exports.Prisma.MonthlyClean624RecordScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  month: 'month',
  status: 'status',
  conductedBy: 'conductedBy',
  initials: 'initials',
  lines: 'lines',
  doneCount: 'doneCount',
  naCount: 'naCount',
  notDoneCount: 'notDoneCount',
  notes: 'notes',
  instructionsVer: 'instructionsVer',
  autoSubmitted: 'autoSubmitted',
  lastEditedBy: 'lastEditedBy',
  lastEditedAt: 'lastEditedAt',
  createdById: 'createdById',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById',
  linkedInstanceId: 'linkedInstanceId',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.Verification624EquipmentScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  section: 'section',
  name: 'name',
  location: 'location',
  inUse: 'inUse',
  sortOrder: 'sortOrder',
  testWeight: 'testWeight',
  weightUnit: 'weightUnit',
  tolerance: 'tolerance',
  retiredAt: 'retiredAt',
  retiredById: 'retiredById',
  createdById: 'createdById',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.Verification624ListScalarFieldEnum = {
  facility: 'facility',
  version: 'version',
  updatedById: 'updatedById',
  updatedAt: 'updatedAt'
};

exports.Prisma.Verification624RecordScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  period: 'period',
  periodStart: 'periodStart',
  periodEnd: 'periodEnd',
  status: 'status',
  conductedBy: 'conductedBy',
  initials: 'initials',
  items: 'items',
  listVersion: 'listVersion',
  okCount: 'okCount',
  failCount: 'failCount',
  notInUseCount: 'notInUseCount',
  notes: 'notes',
  lastEditedBy: 'lastEditedBy',
  lastEditedAt: 'lastEditedAt',
  createdById: 'createdById',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById',
  linkedInstanceId: 'linkedInstanceId',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.FacilitiesChecklistItemScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  groupName: 'groupName',
  name: 'name',
  description: 'description',
  sortOrder: 'sortOrder',
  retiredAt: 'retiredAt',
  retiredById: 'retiredById',
  createdById: 'createdById',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.FacilitiesChecklistListScalarFieldEnum = {
  facility: 'facility',
  version: 'version',
  updatedById: 'updatedById',
  updatedAt: 'updatedAt'
};

exports.Prisma.FacilitiesChecklistRecordScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  period: 'period',
  periodStart: 'periodStart',
  periodEnd: 'periodEnd',
  status: 'status',
  conductedBy: 'conductedBy',
  initials: 'initials',
  items: 'items',
  listVersion: 'listVersion',
  okCount: 'okCount',
  failCount: 'failCount',
  notes: 'notes',
  lastEditedBy: 'lastEditedBy',
  lastEditedAt: 'lastEditedAt',
  createdById: 'createdById',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById',
  linkedInstanceId: 'linkedInstanceId',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ForeignMatterItemScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  section: 'section',
  areaName: 'areaName',
  name: 'name',
  expectedQuantity: 'expectedQuantity',
  sortOrder: 'sortOrder',
  retiredAt: 'retiredAt',
  retiredById: 'retiredById',
  createdById: 'createdById',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ForeignMatterListScalarFieldEnum = {
  facility: 'facility',
  version: 'version',
  updatedById: 'updatedById',
  updatedAt: 'updatedAt'
};

exports.Prisma.ForeignMatterRecordScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  period: 'period',
  periodStart: 'periodStart',
  periodEnd: 'periodEnd',
  status: 'status',
  conductedBy: 'conductedBy',
  initials: 'initials',
  items: 'items',
  listVersion: 'listVersion',
  okCount: 'okCount',
  failCount: 'failCount',
  notes: 'notes',
  lastEditedBy: 'lastEditedBy',
  lastEditedAt: 'lastEditedAt',
  createdById: 'createdById',
  submittedAt: 'submittedAt',
  submittedById: 'submittedById',
  linkedInstanceId: 'linkedInstanceId',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.QualityCounterScalarFieldEnum = {
  kind: 'kind',
  year: 'year',
  lastNumber: 'lastNumber'
};

exports.Prisma.QualityIncidentScalarFieldEnum = {
  id: 'id',
  reference: 'reference',
  facility: 'facility',
  dateReceived: 'dateReceived',
  channel: 'channel',
  customer: 'customer',
  productId: 'productId',
  productName: 'productName',
  lotCode: 'lotCode',
  bestByDate: 'bestByDate',
  description: 'description',
  category: 'category',
  foodSafetyConcern: 'foodSafetyConcern',
  immediateAction: 'immediateAction',
  responseDate: 'responseDate',
  responseChannel: 'responseChannel',
  responseSummary: 'responseSummary',
  capaRequired: 'capaRequired',
  noCapaReason: 'noCapaReason',
  status: 'status',
  closedDate: 'closedDate',
  closedById: 'closedById',
  voidedAt: 'voidedAt',
  voidedById: 'voidedById',
  voidReason: 'voidReason',
  createdById: 'createdById',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.QualityCapaScalarFieldEnum = {
  id: 'id',
  reference: 'reference',
  facility: 'facility',
  source: 'source',
  problem: 'problem',
  rootCause: 'rootCause',
  correctiveAction: 'correctiveAction',
  preventiveAction: 'preventiveAction',
  ownerId: 'ownerId',
  dueDate: 'dueDate',
  effectivenessDate: 'effectivenessDate',
  effectivenessResult: 'effectivenessResult',
  status: 'status',
  closedDate: 'closedDate',
  closedById: 'closedById',
  closedByName: 'closedByName',
  taskInstanceId: 'taskInstanceId',
  voidedAt: 'voidedAt',
  voidedById: 'voidedById',
  voidReason: 'voidReason',
  createdById: 'createdById',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.QualityIncidentCapaScalarFieldEnum = {
  incidentId: 'incidentId',
  capaId: 'capaId',
  linkedById: 'linkedById',
  linkedAt: 'linkedAt'
};

exports.Prisma.QualityAttachmentScalarFieldEnum = {
  id: 'id',
  recordType: 'recordType',
  recordId: 'recordId',
  kind: 'kind',
  fileName: 'fileName',
  fileUrl: 'fileUrl',
  fileSize: 'fileSize',
  mimeType: 'mimeType',
  description: 'description',
  uploadedById: 'uploadedById',
  uploadedAt: 'uploadedAt',
  removedAt: 'removedAt',
  removedById: 'removedById',
  removeReason: 'removeReason'
};

exports.Prisma.QualityEventScalarFieldEnum = {
  id: 'id',
  recordType: 'recordType',
  recordId: 'recordId',
  reference: 'reference',
  action: 'action',
  userId: 'userId',
  userName: 'userName',
  changes: 'changes',
  note: 'note',
  createdAt: 'createdAt'
};

exports.Prisma.QualityReviewScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  period: 'period',
  reviewDate: 'reviewDate',
  reviewedById: 'reviewedById',
  reviewedByName: 'reviewedByName',
  whatWasReviewed: 'whatWasReviewed',
  notes: 'notes',
  counts: 'counts',
  linkedInstanceId: 'linkedInstanceId',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.NotificationScalarFieldEnum = {
  id: 'id',
  userId: 'userId',
  type: 'type',
  instanceId: 'instanceId',
  title: 'title',
  body: 'body',
  dedupeKey: 'dedupeKey',
  createdAt: 'createdAt',
  readAt: 'readAt'
};

exports.Prisma.WorkOrderScalarFieldEnum = {
  id: 'id',
  reference: 'reference',
  facility: 'facility',
  requestType: 'requestType',
  equipmentId: 'equipmentId',
  equipmentName: 'equipmentName',
  problem: 'problem',
  priority: 'priority',
  status: 'status',
  dueDate: 'dueDate',
  requestedById: 'requestedById',
  requestedByName: 'requestedByName',
  requestedAt: 'requestedAt',
  assigneeId: 'assigneeId',
  assigneeName: 'assigneeName',
  startedAt: 'startedAt',
  startDate: 'startDate',
  startTime: 'startTime',
  stopTime: 'stopTime',
  repairedByKind: 'repairedByKind',
  repairedByUserId: 'repairedByUserId',
  repairedByName: 'repairedByName',
  toolsAccounted: 'toolsAccounted',
  workDescription: 'workDescription',
  completedDate: 'completedDate',
  signatureName: 'signatureName',
  signedById: 'signedById',
  signedAt: 'signedAt',
  cancelledAt: 'cancelledAt',
  cancelledById: 'cancelledById',
  cancelReason: 'cancelReason',
  taskInstanceId: 'taskInstanceId',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  requestUpdatedAt: 'requestUpdatedAt'
};

exports.Prisma.WorkOrderEventScalarFieldEnum = {
  id: 'id',
  workOrderId: 'workOrderId',
  reference: 'reference',
  action: 'action',
  userId: 'userId',
  userName: 'userName',
  changes: 'changes',
  note: 'note',
  createdAt: 'createdAt'
};

exports.Prisma.WorkOrderEquipmentScalarFieldEnum = {
  id: 'id',
  facility: 'facility',
  name: 'name',
  sortOrder: 'sortOrder',
  retiredAt: 'retiredAt',
  retiredById: 'retiredById',
  createdById: 'createdById',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.WorkOrderAttachmentScalarFieldEnum = {
  id: 'id',
  workOrderId: 'workOrderId',
  kind: 'kind',
  fileName: 'fileName',
  fileUrl: 'fileUrl',
  pathname: 'pathname',
  fileSize: 'fileSize',
  mimeType: 'mimeType',
  description: 'description',
  uploadedById: 'uploadedById',
  uploadedByName: 'uploadedByName',
  uploadedAt: 'uploadedAt'
};

exports.Prisma.WorkOrderEquipmentListScalarFieldEnum = {
  facility: 'facility',
  version: 'version',
  updatedById: 'updatedById',
  updatedAt: 'updatedAt'
};

exports.Prisma.ShippingCarrierScalarFieldEnum = {
  id: 'id',
  name: 'name',
  sortOrder: 'sortOrder',
  retiredAt: 'retiredAt',
  retiredById: 'retiredById',
  createdById: 'createdById',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ShippingRecordScalarFieldEnum = {
  id: 'id',
  reference: 'reference',
  status: 'status',
  dateShipped: 'dateShipped',
  carrierId: 'carrierId',
  carrierName: 'carrierName',
  customerName: 'customerName',
  invoiceNumber: 'invoiceNumber',
  customerPo: 'customerPo',
  employeeName: 'employeeName',
  notes: 'notes',
  vehicleClean: 'vehicleClean',
  vehicleOdorFree: 'vehicleOdorFree',
  vehicleInsectFree: 'vehicleInsectFree',
  vehicleContaminationFree: 'vehicleContaminationFree',
  transportType: 'transportType',
  temperatureF: 'temperatureF',
  temperatureUnit: 'temperatureUnit',
  temperatureLimitF: 'temperatureLimitF',
  temperatureOutOfRange: 'temperatureOutOfRange',
  docInvoice: 'docInvoice',
  docCoa: 'docCoa',
  docBol: 'docBol',
  docShippingVerification: 'docShippingVerification',
  docReleased: 'docReleased',
  docQuantitiesMatch: 'docQuantitiesMatch',
  poStatus: 'poStatus',
  uncheckedCount: 'uncheckedCount',
  explanation: 'explanation',
  needsAttention: 'needsAttention',
  createdById: 'createdById',
  createdByName: 'createdByName',
  submittedById: 'submittedById',
  submittedByName: 'submittedByName',
  submittedAt: 'submittedAt',
  correctedAt: 'correctedAt',
  correctedById: 'correctedById',
  voidedAt: 'voidedAt',
  voidedById: 'voidedById',
  voidReason: 'voidReason',
  updatedById: 'updatedById',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ShippingEventScalarFieldEnum = {
  id: 'id',
  recordId: 'recordId',
  reference: 'reference',
  action: 'action',
  userId: 'userId',
  userName: 'userName',
  changes: 'changes',
  note: 'note',
  createdAt: 'createdAt'
};

exports.Prisma.ShippingAttachmentScalarFieldEnum = {
  id: 'id',
  recordId: 'recordId',
  fileName: 'fileName',
  fileUrl: 'fileUrl',
  pathname: 'pathname',
  fileSize: 'fileSize',
  mimeType: 'mimeType',
  description: 'description',
  uploadedById: 'uploadedById',
  uploadedByName: 'uploadedByName',
  uploadedAt: 'uploadedAt'
};

exports.Prisma.CronRunScalarFieldEnum = {
  id: 'id',
  job: 'job',
  pacificDate: 'pacificDate',
  slot: 'slot',
  outcome: 'outcome',
  reason: 'reason',
  startedAt: 'startedAt',
  finishedAt: 'finishedAt',
  summary: 'summary',
  error: 'error'
};

exports.Prisma.SortOrder = {
  asc: 'asc',
  desc: 'desc'
};

exports.Prisma.JsonNullValueInput = {
  JsonNull: Prisma.JsonNull
};

exports.Prisma.NullableJsonNullValueInput = {
  DbNull: Prisma.DbNull,
  JsonNull: Prisma.JsonNull
};

exports.Prisma.QueryMode = {
  default: 'default',
  insensitive: 'insensitive'
};

exports.Prisma.NullsOrder = {
  first: 'first',
  last: 'last'
};

exports.Prisma.JsonNullValueFilter = {
  DbNull: Prisma.DbNull,
  JsonNull: Prisma.JsonNull,
  AnyNull: Prisma.AnyNull
};
exports.Role = exports.$Enums.Role = {
  SUPERVISOR: 'SUPERVISOR',
  ADMIN: 'ADMIN'
};

exports.SubmissionStatus = exports.$Enums.SubmissionStatus = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED'
};

exports.PreOpShift = exports.$Enums.PreOpShift = {
  AM: 'AM',
  PM: 'PM'
};

exports.PreOpStatus = exports.$Enums.PreOpStatus = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  PASS_WITH_ISSUES: 'PASS_WITH_ISSUES'
};

exports.BatchSheetStatus = exports.$Enums.BatchSheetStatus = {
  DRAFT: 'DRAFT',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETE: 'COMPLETE',
  PASS: 'PASS',
  FAIL: 'FAIL',
  PASS_WITH_ISSUES: 'PASS_WITH_ISSUES'
};

exports.CleaningArea = exports.$Enums.CleaningArea = {
  MAIN: 'MAIN',
  BARS: 'BARS'
};

exports.CleaningStatus = exports.$Enums.CleaningStatus = {
  COMPLETE: 'COMPLETE',
  INCOMPLETE: 'INCOMPLETE'
};

exports.MaterialCategory = exports.$Enums.MaterialCategory = {
  INGREDIENT: 'INGREDIENT',
  PACKAGING: 'PACKAGING',
  OTHER: 'OTHER'
};

exports.SupplierStatus = exports.$Enums.SupplierStatus = {
  APPROVED: 'APPROVED',
  EXPIRING_SOON: 'EXPIRING_SOON',
  EXPIRED: 'EXPIRED',
  PENDING: 'PENDING',
  INACTIVE: 'INACTIVE'
};

exports.RequirementType = exports.$Enums.RequirementType = {
  ONE_TIME: 'ONE_TIME',
  ANNUAL: 'ANNUAL',
  PER_DELIVERY: 'PER_DELIVERY'
};

exports.TaskRuleTriggerType = exports.$Enums.TaskRuleTriggerType = {
  RECURRING: 'RECURRING',
  PRODUCTION_DAY: 'PRODUCTION_DAY',
  PRODUCTION_PRODUCT: 'PRODUCTION_PRODUCT',
  PRODUCTION_ANY: 'PRODUCTION_ANY',
  ONE_OFF: 'ONE_OFF'
};

exports.RuleInstanceStatus = exports.$Enums.RuleInstanceStatus = {
  UPCOMING: 'UPCOMING',
  DUE_TODAY: 'DUE_TODAY',
  IN_PROGRESS: 'IN_PROGRESS',
  DONE: 'DONE',
  OVERDUE: 'OVERDUE',
  SKIPPED: 'SKIPPED',
  MISSED: 'MISSED'
};

exports.NotificationType = exports.$Enums.NotificationType = {
  TASK_DUE_SOON: 'TASK_DUE_SOON',
  TASK_DUE_TODAY: 'TASK_DUE_TODAY',
  TASK_OVERDUE: 'TASK_OVERDUE',
  TASK_ESCALATED: 'TASK_ESCALATED',
  TASK_MISSED: 'TASK_MISSED',
  WORK_ORDER_ASSIGNED: 'WORK_ORDER_ASSIGNED',
  WORK_ORDER_COMPLETED: 'WORK_ORDER_COMPLETED',
  WORK_ORDER_CANCELLED: 'WORK_ORDER_CANCELLED',
  WORK_ORDER_UPDATED: 'WORK_ORDER_UPDATED'
};

exports.Prisma.ModelName = {
  User: 'User',
  Form: 'Form',
  FormSubmission: 'FormSubmission',
  Record: 'Record',
  PreOpInspection: 'PreOpInspection',
  PreOp624Inspection: 'PreOp624Inspection',
  DailyClean624Record: 'DailyClean624Record',
  BatchSheetTemplate: 'BatchSheetTemplate',
  BatchSheetSubmission: 'BatchSheetSubmission',
  DailyCleaningChecklist: 'DailyCleaningChecklist',
  MonthlyCleaningChecklist: 'MonthlyCleaningChecklist',
  Material: 'Material',
  Supplier: 'Supplier',
  SupplierBrand: 'SupplierBrand',
  SupplierMaterial: 'SupplierMaterial',
  DocumentRequirement: 'DocumentRequirement',
  FormTemplate: 'FormTemplate',
  SupplierDocument: 'SupplierDocument',
  PerDeliveryObligation: 'PerDeliveryObligation',
  SupplierStatusLog: 'SupplierStatusLog',
  Product: 'Product',
  PurchaseOrder: 'PurchaseOrder',
  PurchaseOrderItem: 'PurchaseOrderItem',
  ReceivingRecord: 'ReceivingRecord',
  QuarantineRecord: 'QuarantineRecord',
  InventoryLot: 'InventoryLot',
  InventoryMovement: 'InventoryMovement',
  CycleCount: 'CycleCount',
  InitialStockEntry: 'InitialStockEntry',
  AuditLog: 'AuditLog',
  StockAlertAcknowledgment: 'StockAlertAcknowledgment',
  ForecastExclusion: 'ForecastExclusion',
  InventoryAuditExclusion: 'InventoryAuditExclusion',
  ShipstationProduct: 'ShipstationProduct',
  ShipstationBundleComponent: 'ShipstationBundleComponent',
  ShipstationBundleConfig: 'ShipstationBundleConfig',
  ShipstationShipment: 'ShipstationShipment',
  ShipstationShipmentItem: 'ShipstationShipmentItem',
  ShipstationSyncLog: 'ShipstationSyncLog',
  RdIngredient: 'RdIngredient',
  RdProject: 'RdProject',
  RdIteration: 'RdIteration',
  RdSensoryEvaluation: 'RdSensoryEvaluation',
  RdAttachment: 'RdAttachment',
  RdNutritionProfile: 'RdNutritionProfile',
  MonthlyCleaningDraft: 'MonthlyCleaningDraft',
  InventoryAuditAcknowledgment: 'InventoryAuditAcknowledgment',
  Certification: 'Certification',
  SopDocument: 'SopDocument',
  SopCertificationScope: 'SopCertificationScope',
  SopTag: 'SopTag',
  SopDocumentTag: 'SopDocumentTag',
  SopReviewLog: 'SopReviewLog',
  SopReminder: 'SopReminder',
  Facility: 'Facility',
  TaskRule: 'TaskRule',
  RuleInstance: 'RuleInstance',
  TaskInstanceAudit: 'TaskInstanceAudit',
  MonthlyClean624Record: 'MonthlyClean624Record',
  Verification624Equipment: 'Verification624Equipment',
  Verification624List: 'Verification624List',
  Verification624Record: 'Verification624Record',
  FacilitiesChecklistItem: 'FacilitiesChecklistItem',
  FacilitiesChecklistList: 'FacilitiesChecklistList',
  FacilitiesChecklistRecord: 'FacilitiesChecklistRecord',
  ForeignMatterItem: 'ForeignMatterItem',
  ForeignMatterList: 'ForeignMatterList',
  ForeignMatterRecord: 'ForeignMatterRecord',
  QualityCounter: 'QualityCounter',
  QualityIncident: 'QualityIncident',
  QualityCapa: 'QualityCapa',
  QualityIncidentCapa: 'QualityIncidentCapa',
  QualityAttachment: 'QualityAttachment',
  QualityEvent: 'QualityEvent',
  QualityReview: 'QualityReview',
  Notification: 'Notification',
  WorkOrder: 'WorkOrder',
  WorkOrderEvent: 'WorkOrderEvent',
  WorkOrderEquipment: 'WorkOrderEquipment',
  WorkOrderAttachment: 'WorkOrderAttachment',
  WorkOrderEquipmentList: 'WorkOrderEquipmentList',
  ShippingCarrier: 'ShippingCarrier',
  ShippingRecord: 'ShippingRecord',
  ShippingEvent: 'ShippingEvent',
  ShippingAttachment: 'ShippingAttachment',
  CronRun: 'CronRun'
};

/**
 * This is a stub Prisma Client that will error at runtime if called.
 */
class PrismaClient {
  constructor() {
    return new Proxy(this, {
      get(target, prop) {
        let message
        const runtime = getRuntime()
        if (runtime.isEdge) {
          message = `PrismaClient is not configured to run in ${runtime.prettyName}. In order to run Prisma Client on edge runtime, either:
- Use Prisma Accelerate: https://pris.ly/d/accelerate
- Use Driver Adapters: https://pris.ly/d/driver-adapters
`;
        } else {
          message = 'PrismaClient is unable to run in this browser environment, or has been bundled for the browser (running in `' + runtime.prettyName + '`).'
        }
        
        message += `
If this is unexpected, please open an issue: https://pris.ly/prisma-prisma-bug-report`

        throw new Error(message)
      }
    })
  }
}

exports.PrismaClient = PrismaClient

Object.assign(exports, Prisma)
