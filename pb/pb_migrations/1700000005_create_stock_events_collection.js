/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const usersCollection = app.findCollectionByNameOrId("_pb_users_auth_");
  const itemsCollection = app.findCollectionByNameOrId("items");

  // User-scoped stock movement log for inventory usage analysis
  const stockEventsCollection = new Collection({
    name: "stock_events",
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
        name: "item_name",
        type: "text",
        required: false,
        max: 150,
      },
      {
        name: "action",
        type: "text",
        required: true,
        max: 16,
      },
      {
        name: "amount",
        type: "number",
        required: true,
        min: 0,
      },
      {
        name: "delta",
        type: "number",
        required: true,
      },
      {
        name: "previous_stock",
        type: "number",
        required: false,
      },
      {
        name: "new_stock",
        type: "number",
        required: false,
      },
      {
        name: "source",
        type: "text",
        required: false,
        max: 32,
      },
      {
        name: "unit_code",
        type: "text",
        required: false,
        max: 80,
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

  app.save(stockEventsCollection);
}, (app) => {
  try {
    const col = app.findCollectionByNameOrId("stock_events");
    app.delete(col);
  } catch (_) {}
});
