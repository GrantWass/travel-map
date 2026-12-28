from db import get_cursor


def list_shared_collections(user_id):
    with get_cursor() as cur:
        cur.execute("SELECT to_regclass('plan_collaborators') AS table_name")
        if not cur.fetchone()["table_name"]:
            return []
        cur.execute(
            """
            SELECT c.collection_id, c.name, t.name AS owner_name
            FROM plan_collaborators m
            JOIN plan_collections c USING (collection_id)
            JOIN travelers t ON t.user_id = c.owner_user_id
            WHERE m.user_id = %s
            ORDER BY c.name, c.collection_id
            """,
            (user_id,),
        )
        return cur.fetchall()


def leave_shared_collection(user_id, collection_id):
    with get_cursor(commit=True) as cur:
        cur.execute(
            "DELETE FROM plan_collaborators WHERE collection_id = %s AND user_id = %s",
            (collection_id, user_id),
        )


def manage_collaborators(owner_id, name, method, member_id=None):
    with get_cursor(commit=True) as cur:
        cur.execute(
            """
            SELECT collection_id FROM plan_collections
            WHERE owner_user_id = %s AND name = %s FOR UPDATE
            """,
            (owner_id, name),
        )
        collection = cur.fetchone()
        if not collection:
            return None
        collection_id = collection["collection_id"]
        if method == "POST":
            cur.execute(
                """
                INSERT INTO plan_collaborators (collection_id, user_id)
                SELECT %s, %s WHERE EXISTS (
                    SELECT 1 FROM friendships WHERE status = 'accepted'
                    AND ((requester_id = %s AND addressee_id = %s)
                      OR (requester_id = %s AND addressee_id = %s))
                )
                ON CONFLICT DO NOTHING
                """,
                (collection_id, member_id, owner_id, member_id, member_id, owner_id),
            )
        elif method == "DELETE":
            cur.execute(
                "DELETE FROM plan_collaborators WHERE collection_id = %s AND user_id = %s",
                (collection_id, member_id),
            )
        cur.execute(
            """
            SELECT t.user_id, t.name FROM plan_collaborators m
            JOIN travelers t USING (user_id)
            WHERE m.collection_id = %s ORDER BY t.name, t.user_id
            """,
            (collection_id,),
        )
        return cur.fetchall()


# Only these id-based operations may act on an owner's existing rows.
_ITEM_TARGETS = {
    "toggle_activity": ("saved_plan_items", "user_id", "item_id", "activity_id", "activity"),
    "toggle_lodging": ("saved_plan_items", "user_id", "item_id", "lodge_id", "lodging"),
    "update_custom_plan_item": ("plan_custom_items", "owner_user_id", "custom_item_id", "custom_item_id", None),
    "delete_custom_plan_item": ("plan_custom_items", "owner_user_id", "custom_item_id", "custom_item_id", None),
    "update_plan_journey": ("plan_journeys", "owner_user_id", "journey_id", "journey_id", None),
    "delete_plan_journey": ("plan_journeys", "owner_user_id", "journey_id", "journey_id", None),
}


def lock_shared_collection(cur, collection_id, user_id):
    cur.execute(
        """
        SELECT owner_user_id, name FROM plan_collections
        WHERE collection_id = %s FOR UPDATE
        """,
        (collection_id,),
    )
    plan = cur.fetchone()
    if plan:
        cur.execute(
            "SELECT 1 FROM plan_collaborators WHERE collection_id = %s AND user_id = %s",
            (collection_id, user_id),
        )
        if cur.fetchone():
            return plan
    return None


def can_edit_item(cur, endpoint, args, owner_id, collection):
    table, owner_column, id_column, arg, item_type = _ITEM_TARGETS[endpoint]
    query = f"SELECT 1 FROM {table} WHERE {owner_column} = %s AND {id_column} = %s AND collection_name = %s"
    params = [owner_id, args[arg], collection]
    if item_type:
        query += " AND item_type = %s"
        params.append(item_type)
    cur.execute(query + " FOR UPDATE", params)
    return cur.fetchone() is not None


def scope_plans_response(cur, plans, name):
    plans["collections"] = [name]
    for key in ("saved_items", "custom_items", "journeys"):
        plans[key] = [item for item in plans[key] if item["collection_name"] == name]
    plans["collection_details"] = [plan for plan in plans["collection_details"] if plan["name"] == name]

    for item_type, table, id_column in (
        ("activity", "activities", "activity_id"),
        ("lodging", "lodgings", "lodge_id"),
    ):
        ids = [item["item_id"] for item in plans["saved_items"] if item["item_type"] == item_type]
        plans[f"saved_{item_type}_ids"] = ids
        if not ids:
            plans[f"shared_{item_type}_stops"] = []
            continue
        location = "s.location" if item_type == "activity" else "NULL"
        cur.execute(
            f"""
            SELECT {location} AS location, s.{id_column}, s.trip_id, s.title, s.description, s.address, s.thumbnail_url,
                   s.cost::double precision AS cost, s.link_url,
                   s.latitude, s.longitude, t.title AS trip_title,
                   t.thumbnail_url AS trip_thumbnail
            FROM {table} s LEFT JOIN trips t ON t.trip_id = s.trip_id
            WHERE s.{id_column} = ANY(%s)
            """,
            (ids,),
        )
        plans[f"shared_{item_type}_stops"] = cur.fetchall()
    return plans
