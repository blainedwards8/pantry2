/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const usersCollection = app.findCollectionByNameOrId("_pb_users_auth_");

  // 1. Create "locations" collection (user-scoped)
  const locationsCollection = new Collection({
    name: "locations",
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
        name: "description",
        type: "text",
        required: false,
        max: 300,
      },
      {
        name: "color",
        type: "text",
        required: false,
        max: 40,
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

  app.save(locationsCollection);

  // 2. Create "items" collection (user-scoped, links to "locations")
  const itemsCollection = new Collection({
    name: "items",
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
        max: 150,
      },
      {
        name: "category",
        type: "text",
        required: false,
        max: 80,
      },
      {
        name: "unit",
        type: "text",
        required: false,
        max: 40,
      },
      {
        name: "target_amount",
        type: "number",
        required: false,
        min: 0,
      },
      {
        name: "in_stock",
        type: "number",
        required: false,
        min: 0,
      },
      {
        name: "location",
        type: "relation",
        required: false,
        collectionId: locationsCollection.id,
        cascadeDelete: false,
        maxSelect: 1,
      },
      {
        name: "notes",
        type: "text",
        required: false,
        max: 500,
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

  app.save(itemsCollection);
}, (app) => {
  try {
    const items = app.findCollectionByNameOrId("items");
    app.delete(items);
  } catch (_) {}

  try {
    const locations = app.findCollectionByNameOrId("locations");
    app.delete(locations);
  } catch (_) {}
});
