/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const usersCollection = app.findCollectionByNameOrId("_pb_users_auth_");
  const itemsCollection = app.findCollectionByNameOrId("items");

  // Individualized item units (e.g. butcher packs of steaks/roasts with unique QR codes)
  const itemUnitsCollection = new Collection({
    name: "item_units",
    type: "base",
    listRule: '@request.auth.id != "" && user = @request.auth.id',
    viewRule: '@request.auth.id != "" && user = @request.auth.id',
    createRule: '@request.auth.id != "" && @request.body.user = @request.auth.id',
    updateRule: '@request.auth.id != "" && user = @request.auth.id && (@request.body.user:isset = false || @request.body.user = @request.auth.id)',
    deleteRule: '@request.auth.id != "" && user = @request.auth.id',
    fields: [
      {
        name: "item",
        type: "relation",
        required: true,
        collectionId: itemsCollection.id,
        cascadeDelete: true,
        maxSelect: 1,
      },
      {
        name: "code",
        type: "text",
        required: true,
        min: 3,
        max: 80,
      },
      {
        name: "label",
        type: "text",
        required: false,
        max: 120,
      },
      {
        name: "weight",
        type: "number",
        required: false,
        min: 0,
      },
      {
        name: "weight_unit",
        type: "text",
        required: false,
        max: 16,
      },
      {
        name: "date_packed",
        type: "text",
        required: false,
        max: 32,
      },
      {
        name: "expires_at",
        type: "text",
        required: false,
        max: 32,
      },
      {
        name: "status",
        type: "text",
        required: false,
        max: 24,
      },
      {
        name: "consumed_at",
        type: "text",
        required: false,
        max: 40,
      },
      {
        name: "notes",
        type: "text",
        required: false,
        max: 300,
      },
      {
        name: "user",
        type: "relation",
        required: true,
        collectionId: usersCollection.id,
        cascadeDelete: true,
        maxSelect: 1,
      },
      {
        name: "created",
        type: "autodate",
        onCreate: true,
        onUpdate: false,
      },
      {
        name: "updated",
        type: "autodate",
        onCreate: true,
        onUpdate: true,
      },
    ],
  });

  app.save(itemUnitsCollection);
}, (app) => {
  try {
    const itemUnits = app.findCollectionByNameOrId("item_units");
    app.delete(itemUnits);
  } catch (_) {}
});
