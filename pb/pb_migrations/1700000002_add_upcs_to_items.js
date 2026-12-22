/// <reference path="../pb_data/types.d.ts" />
migrate((app) => {
  const itemsCollection = app.findCollectionByNameOrId("items");

  itemsCollection.fields.add(
    new Field({
      name: "upcs",
      type: "json",
      required: false,
      maxSize: 50000,
    })
  );

  app.save(itemsCollection);
}, (app) => {
  const itemsCollection = app.findCollectionByNameOrId("items");
  itemsCollection.fields.removeByName("upcs");
  app.save(itemsCollection);
});
