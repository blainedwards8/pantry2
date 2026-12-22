/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const usersCollection = app.findCollectionByNameOrId("_pb_users_auth_");

  // User-scoped hardware barcode scanners (e.g. ESP32 + Inateck BCST-72)
  const scannersCollection = new Collection({
    name: "scanners",
    type: "base",
    listRule: '@request.auth.id != "" && user = @request.auth.id',
    viewRule: '@request.auth.id != "" && user = @request.auth.id',
    createRule: '@request.auth.id != "" && @request.body.user = @request.auth.id',
    updateRule: '@request.auth.id != "" && user = @request.auth.id && (@request.body.user:isset = false || @request.body.user = @request.auth.id)',
    deleteRule: '@request.auth.id != "" && user = @request.auth.id',
    fields: [
      {
        name: "name",
        type: "text",
        required: true,
        min: 1,
        max: 100,
      },
      {
        name: "token",
        type: "text",
        required: true,
        min: 8,
        max: 128,
      },
      {
        name: "default_action",
        type: "text",
        required: false,
        max: 20,
      },
      {
        name: "bt_name",
        type: "text",
        required: false,
        max: 100,
      },
      {
        name: "last_seen",
        type: "text",
        required: false,
        max: 60,
      },
      {
        name: "last_upc",
        type: "text",
        required: false,
        max: 64,
      },
      {
        name: "last_item_name",
        type: "text",
        required: false,
        max: 150,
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

  app.save(scannersCollection);
}, (app) => {
  try {
    const scanners = app.findCollectionByNameOrId("scanners");
    app.delete(scanners);
  } catch (_) {}
});
